/**
 * GET /api/evaluation/queue
 *
 * Review queue for the AI Evaluation Studio (/evaluation page): the most
 * recent failed evaluation results from ai_eval_results, mapped to the
 * queue-item shape the page renders.
 */
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { safeError, safeInternalError } from '@/lib/api/safe-error';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return safeError('Sign-in verification is temporarily unavailable', 503);
  }
  const user = verifiedSession.user;
  const authError = verifiedSession.error;
  if (authError || !user) return safeError('Unauthorized', 401);

  const db = await requireAdminClient();
  const { data: profile } = await db
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  if (!profile || !['admin', 'super_admin'].includes(profile.role)) {
    return safeError('Forbidden', 403);
  }

  const { data, error } = await db
    .from('ai_eval_results')
    .select('id, run_id, case_id, category, passed, error_message, assertions, created_at')
    .eq('passed', false)
    .is('review_status', null)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) return safeInternalError(error, 'Failed to load evaluation queue');

  return NextResponse.json({
    data: (data ?? []).map((r) => {
      const reasons: string[] = [];
      if (r.error_message) reasons.push(String(r.error_message));
      const assertions = Array.isArray(r.assertions) ? r.assertions : [];
      for (const a of assertions as Array<Record<string, unknown>>) {
        if (a && a.passed === false && a.name) reasons.push(String(a.name));
      }
      return {
        id: r.id,
        resultId: r.id,
        taskId: r.case_id ?? '',
        status: 'needs_review',
        priority: 'normal',
        failureReasons: reasons,
        createdAt: r.created_at,
      };
    }),
  });
}

export async function PATCH(request: NextRequest) {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return safeError('Sign-in verification is temporarily unavailable', 503);
  }
  const user = verifiedSession.user;
  if (verifiedSession.error || !user) return safeError('Unauthorized', 401);
  const db = await requireAdminClient();
  const { data: profile } = await db.from('profiles').select('role').eq('id', user.id).maybeSingle();
  if (!profile || !['admin', 'super_admin'].includes(profile.role)) return safeError('Forbidden', 403);

  const body = await request.json().catch(() => ({}));
  const id = typeof body.id === 'string' ? body.id : '';
  const decision = body.decision === 'approved' ? 'approved' : body.decision === 'rejected' ? 'rejected' : null;
  if (!id || !decision) return safeError('id and decision (approved|rejected) are required', 400);

  const { data, error } = await db.from('ai_eval_results')
    .update({ review_status: decision, reviewed_by: user.id, reviewed_at: new Date().toISOString() })
    .eq('id', id).is('review_status', null).select('id, review_status').maybeSingle();
  if (error) return safeInternalError(error, 'Failed to record review decision');
  if (!data) return safeError('Queue item not found or already reviewed', 404);
  return NextResponse.json({ success: true, data });
}
