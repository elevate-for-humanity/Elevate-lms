export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { performInternalLookup } from '@/lib/ai/internal-lookup';

/**
 * The virtual-assistant lookup door (owner addition, Dec 29, 2026):
 * the one sanctioned way an internal person reaches outside
 * information for system work. POST { workObject: { kind, id },
 * purpose, query } — the lookup is filed against the work object
 * with its purpose stated, executed as a bounded task by
 * lib/ai/internal-lookup.ts, logged end to end on the
 * internal-usage ledger, and counted against the person's
 * internal quota. Refusals come back with the visible notice —
 * never a silent failure.
 */
export async function POST(request: NextRequest) {
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  const body = (await request.json().catch(() => ({}))) as {
    workObject?: unknown;
    purpose?: unknown;
    query?: unknown;
  };

  const db = await requireAdminClient();
  const result = await performInternalLookup(db, {
    actorId: auth.id,
    workObject: body.workObject,
    purpose: typeof body.purpose === 'string' ? body.purpose : null,
    query: typeof body.query === 'string' ? body.query : null,
  });

  if (result.ok === false) {
    return NextResponse.json(
      { error: result.notice, code: result.reason },
      { status: result.reason === 'quota_exceeded' ? 429 : 403 },
    );
  }
  return NextResponse.json({
    answer: result.answer,
    sources: result.sources,
    summarized: result.summarized,
  });
}
