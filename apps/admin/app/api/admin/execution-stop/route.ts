import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { setExecutionStop } from '@/lib/platform/execution-stop';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The emergency stop console API (Dec 29, 2026; Kojiro G5/K18).
 *
 * GET  — every execution_controls row (global / invicta / paris),
 *        as the table holds it; the table is the truth, this route
 *        is a read model plus the owner's switch.
 * POST — engage or release ONE scope: { scope, stopped, reason? }.
 *        Admin-gated like every /api/admin route. The acting
 *        admin's email is written to the row as updated_by, so the
 *        ledger of who stopped (or released) what is on the row
 *        itself.
 *
 * A stop is a pause, never a failure: engaging one refuses new
 * Invicta admissions before any credit moves and holds the
 * studio-step drain from starting new steps; queued work waits
 * and resumes on release. Nothing here settles, fails, or refunds
 * any job.
 */

const SCOPES = ['global', 'invicta', 'paris'] as const;
type Scope = (typeof SCOPES)[number];

export async function GET(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  try {
    const db = await requireAdminClient();
    const { data, error } = await db
      .from('execution_controls')
      .select('scope, stopped, reason, updated_by, updated_at')
      .order('scope');
    if (error) throw error;
    return NextResponse.json({ controls: data ?? [] });
  } catch (err) {
    logger.error('execution-stop GET failed', { error: String(err) });
    return NextResponse.json(
      { error: 'Execution control state could not be read.' },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  let body: { scope?: unknown; stopped?: unknown; reason?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const scope = body.scope as Scope;
  if (!SCOPES.includes(scope) || typeof body.stopped !== 'boolean') {
    return NextResponse.json(
      { error: 'Body must name a scope (global | invicta | paris) and a boolean stopped.' },
      { status: 400 },
    );
  }
  const reason = typeof body.reason === 'string' ? body.reason : null;
  const updatedBy = auth.email ?? auth.userId ?? 'admin';

  try {
    const db = await requireAdminClient();
    const result = await setExecutionStop(db, {
      scope,
      stopped: body.stopped,
      reason,
      updatedBy,
    });
    if (!result.ok) throw new Error(result.error ?? 'update failed');
    const { data, error } = await db
      .from('execution_controls')
      .select('scope, stopped, reason, updated_by, updated_at')
      .order('scope');
    if (error) throw error;
    logger.info('execution-stop changed', { scope, stopped: body.stopped, updatedBy });
    return NextResponse.json({ controls: data ?? [] });
  } catch (err) {
    logger.error('execution-stop POST failed', { error: String(err) });
    return NextResponse.json(
      { error: 'The stop could not be changed. Its previous state still stands.' },
      { status: 500 },
    );
  }
}
