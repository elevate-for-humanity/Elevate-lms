export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { executeGovernedEllieAction } from '@/lib/ellie/governed-executor';
import {
  isStudentEllieSession,
  validateStudentOriginPendingAction,
} from '@/lib/ellie/student-ellie';
import type { EllieActionType } from '@/lib/ellie/actions';

// POST /api/admin/ai-assistant/approve
// Body: { actionId: string, decision: 'approve' | 'reject' }
//
// Flow:
//   1. Load the pending action row (must belong to the requesting admin, or
//      be a student-originated Ellie request staged from the student surface)
//   2. If rejected — mark rejected, return
//   3. If approved — execute through the canonical policy gate, write audit_log, mark executed
export async function POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'strict');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  const { actionId, decision } = body as { actionId?: string; decision?: 'approve' | 'reject' };

  if (!actionId) {
    return NextResponse.json({ error: 'actionId is required' }, { status: 400 });
  }
  if (decision !== 'approve' && decision !== 'reject') {
    return NextResponse.json({ error: 'decision must be "approve" or "reject"' }, { status: 400 });
  }

  const db = await requireAdminClient();

  const ownLoad = await db
    .from('ellie_pending_actions')
    .select('*')
    .eq('id', actionId)
    .eq('requested_by', auth.id)
    .eq('status', 'pending')
    .single();

  let pending = ownLoad.error ? null : ownLoad.data;
  let studentOrigin = Boolean(pending?.student_origin_verified && isStudentEllieSession(pending.session_id));
  if (pending && isStudentEllieSession(pending.session_id) && !studentOrigin) pending = null;

  if (!pending) {
    // Student-originated requests (staged by Ellie on the student surface,
    // session_id 'student:…') are requested by the student but resolved by
    // an admin here. They are the only rows an admin may resolve that they
    // did not request themselves, and they are re-validated against the
    // student's own records before execution below.
    const studentLoad = await db
      .from('ellie_pending_actions')
      .select('*')
      .eq('id', actionId)
      .eq('status', 'pending')
      .eq('student_origin_verified', true)
      .like('session_id', 'student:%')
      .single();
    if (!studentLoad.error && studentLoad.data?.student_origin_verified === true && isStudentEllieSession(studentLoad.data.session_id as string)) {
      pending = studentLoad.data;
      studentOrigin = true;
    }
  }

  if (!pending) {
    return NextResponse.json(
      { error: 'Action not found, already resolved, or not yours.' },
      { status: 404 },
    );
  }

  const age = Date.now() - new Date(pending.created_at as string).getTime();
  // Student-originated requests are asynchronous (a student asks, staff
  // review later), so the 30-minute anti-staleness expiry that guards an
  // admin's own staged actions does not apply to them.
  const expired = !studentOrigin && age > 30 * 60 * 1000;
  const status = expired || decision === 'reject' ? 'rejected' : 'approved';
  const claimQuery = db.from('ellie_pending_actions')
    .update({ status, resolved_at: new Date().toISOString(), ...(expired ? { result: { reason: 'expired' } } : {}) })
    .eq('id', actionId).eq('status', 'pending');
  const { data: claimed, error: claimError } = await (studentOrigin
    ? claimQuery.eq('requested_by', pending.requested_by).eq('student_origin_verified', true).like('session_id', 'student:%')
    : claimQuery.eq('requested_by', auth.id)).select('id').maybeSingle();
  if (claimError) return NextResponse.json({ error: 'The pending action could not be claimed.' }, { status: 503 });
  if (!claimed) return NextResponse.json({ error: 'Another request already resolved this action.' }, { status: 409 });
  if (expired) return NextResponse.json({ error: 'Action expired (>30 min). Ask Ellie again.' }, { status: 410 });
  if (decision === 'reject') {
    await writeAuditLog(db, auth.id, pending.action_type as string, pending.params as Record<string, unknown>, { cancelled: true }, 'rejected');
    return NextResponse.json({ ok: true, status: 'rejected' });
  }

  if (studentOrigin) {
    // Defense in depth: a student-staged row executes only if its params
    // still point at the requesting student's own records and its action
    // type is on the student allowlist.
    const validationError = await validateStudentOriginPendingAction(db, {
      action_type: pending.action_type as string,
      params: pending.params as Record<string, unknown>,
      requested_by: pending.requested_by as string,
    });
    if (validationError) {
      await db
        .from('ellie_pending_actions')
        .update({ status: 'failed', result: { error: validationError } })
        .eq('id', actionId);
      await writeAuditLog(db, auth.id, pending.action_type as string, pending.params as Record<string, unknown>, { error: validationError }, 'failed');
      return NextResponse.json({ error: validationError }, { status: 422 });
    }
  }

  let result;
  try {
    result = await executeGovernedEllieAction(
      pending.action_type as EllieActionType,
      pending.params as Record<string, unknown>,
      db,
      {
        mode: 'human_approved',
        actorId: auth.id,
        reason: 'Approved through Ellie pending-action review.',
      },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown execution error';
    await db
      .from('ellie_pending_actions')
      .update({ status: 'failed', result: { error: message } })
      .eq('id', actionId);

    await writeAuditLog(db, auth.id, pending.action_type as string, pending.params as Record<string, unknown>, { error: message }, 'failed');

    return NextResponse.json({ error: message }, { status: 500 });
  }

  const outcome = result.success ? 'executed' : 'failed';
  await db
    .from('ellie_pending_actions')
    .update({ status: outcome, result })
    .eq('id', actionId);

  await writeAuditLog(db, auth.id, pending.action_type as string, pending.params as Record<string, unknown>, result, result.success ? 'executed' : 'failed');

  return NextResponse.json({ ok: result.success, status: outcome, result });
}

async function writeAuditLog(
  db: Awaited<ReturnType<typeof requireAdminClient>>,
  userId: string,
  action: string,
  params: Record<string, unknown>,
  result: unknown,
  status: string,
) {
  await db.from('audit_logs').insert({
    actor_id: userId,
    actor_type: 'admin',
    action: `ellie.${action}`,
    resource_type: 'ellie_action',
    metadata: { params, result, status, source: 'ellie' },
  }).then(() => {}, () => {});
}
