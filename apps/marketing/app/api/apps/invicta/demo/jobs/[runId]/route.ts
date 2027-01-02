import { NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { verifyDemoClaim } from '@/lib/invicta/demo-jobs';
import { getInvictaLiveFeed } from '@/lib/invicta/live-feed';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/apps/invicta/demo/jobs/[runId]?after=<eventId>
 *
 * The demo panel's live read of a REAL job: the same feed builder
 * the customer's own Studio polls (getInvictaLiveFeed — run,
 * steps with their extracted work evidence, events after the
 * cursor, artifacts), evaluated as the demo fixture for a run the
 * presented claim token owns, plus the platform lane's staged
 * state and file list so the panel can show the actual
 * deliverable. Authorization is the claim token (header
 * `x-invicta-demo-claim` or `?claim=`); a wrong token reads as
 * not found — the demo never confirms a job it cannot bind.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ runId: string }> },
) {
  const { runId } = await params;
  const url = new URL(request.url);
  const claimToken =
    request.headers.get('x-invicta-demo-claim') ?? url.searchParams.get('claim') ?? '';
  const afterRaw = Number(url.searchParams.get('after') ?? '0');
  const after = Number.isFinite(afterRaw) && afterRaw > 0 ? Math.floor(afterRaw) : 0;

  const db = await requireAdminClient();
  const verified = await verifyDemoClaim(db, runId, claimToken);
  if (!verified) {
    return NextResponse.json({ error: 'Demo job not found.' }, { status: 404 });
  }

  const feed = await getInvictaLiveFeed(db, verified.demoUserId, runId, after);
  if (!feed) {
    return NextResponse.json({ error: 'Demo job not found.' }, { status: 404 });
  }

  const { data: jobRow } = await db
    .from('invicta_platform_jobs')
    .select('state, result')
    .eq('run_id', runId)
    .eq('owner_id', verified.demoUserId)
    .maybeSingle();
  const result = (jobRow?.result ?? null) as
    | { previewFile?: string; files?: Array<{ path: string }> }
    | null;

  return NextResponse.json({
    ...feed,
    demo: {
      state: jobRow?.state ?? null,
      previewFile: result?.previewFile ?? null,
      files: result?.files?.map((f) => f.path) ?? null,
    },
  });
}
