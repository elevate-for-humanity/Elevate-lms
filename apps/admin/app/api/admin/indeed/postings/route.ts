/**
 * Company job postings tracked for Indeed (our own hiring — e.g.
 * 2Exclusive Platinum Cleaning), distinct from the partner-employer
 * job_postings table behind /jobs.
 *
 * GET   /api/admin/indeed/postings — list tracked postings, newest first.
 * POST  /api/admin/indeed/postings — create a draft posting record.
 * PATCH /api/admin/indeed/postings — update a posting (status, indeed_url).
 *
 * Indeed has no posting API on this account tier, so nothing here posts
 * to Indeed: staff create the posting in the Indeed employer account
 * (deep-linked from /jobs/indeed), then paste the live URL back and mark
 * the record live. A record can only be marked live with an Indeed URL —
 * the register never claims a posting is on Indeed without one.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { safeError, safeInternalError } from '@/lib/api/safe-error';

export const dynamic = 'force-dynamic';

const POSTING_STATUSES = ['draft', 'live', 'closed'] as const;

const indeedUrl = z
  .string()
  .url()
  .refine((value) => {
    try {
      return new URL(value).hostname.endsWith('indeed.com');
    } catch {
      return false;
    }
  }, 'indeed_url must be an indeed.com URL');

const createSchema = z.object({
  title: z.string().min(3).max(160),
  company: z.string().min(1).max(160).optional(),
  location: z.string().min(1).max(160),
  pay: z.string().max(120).optional(),
  schedule: z.string().max(240).optional(),
  description: z.string().min(20).max(8000),
  startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const patchSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(POSTING_STATUSES).optional(),
  indeedUrl: indeedUrl.optional(),
});

export async function GET(request: NextRequest) {
  const rl = await applyRateLimit(request, 'api');
  if (rl) return rl;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  const db = await requireAdminClient();
  if (!db) return safeError('Service unavailable', 503);

  const { data, error } = await db
    .from('indeed_job_postings')
    .select('id, slug, title, company, location, pay, schedule, description, status, indeed_url, starts_on, created_at, updated_at')
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) return safeInternalError(error, 'Failed to list Indeed postings');
  return NextResponse.json({ ok: true, postings: data ?? [] });
}

export async function POST(request: NextRequest) {
  const rl = await applyRateLimit(request, 'strict');
  if (rl) return rl;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  let body: z.infer<typeof createSchema>;
  try {
    body = createSchema.parse(await request.json());
  } catch {
    return safeError('title, location, and a description of at least 20 characters are required', 400);
  }

  const db = await requireAdminClient();
  if (!db) return safeError('Service unavailable', 503);

  const slug = body.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 80);

  const { data, error } = await db
    .from('indeed_job_postings')
    .insert({
      slug: `${slug}-${Date.now().toString(36)}`,
      title: body.title,
      company: body.company ?? '2Exclusive Platinum Cleaning',
      location: body.location,
      pay: body.pay ?? null,
      schedule: body.schedule ?? null,
      description: body.description,
      starts_on: body.startsOn ?? null,
      created_by: auth.userId,
    })
    .select('id, slug, title, company, location, pay, schedule, description, status, indeed_url, starts_on, created_at, updated_at')
    .single();

  if (error) return safeInternalError(error, 'Failed to create Indeed posting');
  return NextResponse.json({ ok: true, posting: data }, { status: 201 });
}

export async function PATCH(request: NextRequest) {
  const rl = await applyRateLimit(request, 'strict');
  if (rl) return rl;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  let body: z.infer<typeof patchSchema>;
  try {
    body = patchSchema.parse(await request.json());
  } catch {
    return safeError('id, and optionally a valid status or indeed.com URL, are required', 400);
  }

  const db = await requireAdminClient();
  if (!db) return safeError('Service unavailable', 503);

  if (body.status === 'live') {
    let liveUrl = body.indeedUrl;
    if (!liveUrl) {
      const { data: existing } = await db
        .from('indeed_job_postings')
        .select('indeed_url')
        .eq('id', body.id)
        .maybeSingle();
      liveUrl = existing?.indeed_url ?? undefined;
    }
    if (!liveUrl) {
      return safeError('Paste the live Indeed posting URL before marking this posting live.', 400);
    }
  }

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (body.status) patch.status = body.status;
  if (body.indeedUrl) patch.indeed_url = body.indeedUrl;

  const { data, error } = await db
    .from('indeed_job_postings')
    .update(patch)
    .eq('id', body.id)
    .select('id, slug, title, company, location, pay, schedule, description, status, indeed_url, starts_on, created_at, updated_at')
    .maybeSingle();

  if (error) return safeInternalError(error, 'Failed to update Indeed posting');
  if (!data) return safeError('Posting not found', 404);
  return NextResponse.json({ ok: true, posting: data });
}
