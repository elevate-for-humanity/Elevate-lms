import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { searchOnetOccupations } from '@/lib/onet/client';
import { getSecrets, hydrateProcessEnv } from '@/lib/secrets';
import { importGovernmentJobs } from '@/lib/industry/job-feed-import';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';


function text(value: unknown): string { return typeof value === 'string' ? value.trim() : ''; }

async function sourceCounts() {
  const db = await requireAdminClient();
  const { data, error } = await db
    .from('government_job_feed')
    .select('source,imported_at')
    .order('imported_at', { ascending: false })
    .limit(1000);
  if (error) throw error;

  const counts = new Map<string, { records: number; latestImport: string | null }>();
  for (const row of data ?? []) {
    const source = String(row.source ?? 'unknown');
    const current = counts.get(source) ?? { records: 0, latestImport: null };
    current.records += 1;
    if (!current.latestImport && row.imported_at) current.latestImport = row.imported_at;
    counts.set(source, current);
  }
  return Object.fromEntries(counts);
}

export async function GET(request: NextRequest) {
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  await hydrateProcessEnv();
  const secretState = await getSecrets(['USAJOBS_API_KEY','USAJOBS_USER_AGENT_EMAIL','CAREERONESTOP_USER_ID','CAREERONESTOP_API_KEY','CAREERONESTOP_TOKEN','ONET_API_KEY']);
  const db = await requireAdminClient();
  const limitRaw = Number(new URL(request.url).searchParams.get('limit') ?? '50');
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(100, Math.trunc(limitRaw))) : 50;
  const { data, error } = await db
    .from('government_job_feed')
    .select('id,source,external_id,title,organization,location,salary_range,job_type,remote_type,description,application_url,posted_at,closes_at,imported_at')
    .order('imported_at', { ascending: false })
    .limit(limit);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    configured: {
      usajobs: Boolean(secretState.USAJOBS_API_KEY && secretState.USAJOBS_USER_AGENT_EMAIL),
      careerOneStop: Boolean(
        secretState.CAREERONESTOP_USER_ID &&
        (secretState.CAREERONESTOP_API_KEY || secretState.CAREERONESTOP_TOKEN),
      ),
      onet: Boolean(secretState.ONET_API_KEY),
    },
    sources: await sourceCounts(),
    jobs: data ?? [],
    count: data?.length ?? 0,
  });
}

export async function POST(request: NextRequest) {
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => ({}));
  const keyword = text(body?.keyword) || 'barber';
  const location = text(body?.location) || 'Indiana';
  const requestedLimit = Number(body?.limit ?? 25);
  const limit = Number.isFinite(requestedLimit)
    ? Math.max(1, Math.min(100, Math.trunc(requestedLimit)))
    : 25;

  const [importSettled, onetSettled] = await Promise.allSettled([
    importGovernmentJobs({ keyword, location, limit }),
    searchOnetOccupations(keyword, 10),
  ]);
  if (importSettled.status === 'rejected') {
    return NextResponse.json(
      {
        error:
          importSettled.reason instanceof Error
            ? importSettled.reason.message
            : String(importSettled.reason),
      },
      { status: 500 },
    );
  }
  const { imported, errors } = importSettled.value;
  const onet = onetSettled.status === 'fulfilled' ? onetSettled.value : [];

  return NextResponse.json({
    ok: true,
    keyword,
    location,
    imported,
    onet: {
      configured: Boolean(process.env.ONET_API_KEY),
      occupations: onet,
      attribution: 'O*NET® is a trademark of USDOL/ETA.',
    },
    errors: {
      usaJobs: errors.usaJobs,
      careerOneStop: errors.careerOneStop,
      onet: onetSettled.status === 'rejected' ? String(onetSettled.reason) : null,
    },
    sources: await sourceCounts(),
  });
}
