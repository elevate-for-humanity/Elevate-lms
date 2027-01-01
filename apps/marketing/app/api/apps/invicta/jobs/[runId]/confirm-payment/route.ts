import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/apps/invicta/jobs/[runId]/confirm-payment
 * { confirmationId }
 *
 * The customer's own confirmation of one parked payment step of a
 * work-tier browser job. The spending rule of the transacting tier
 * lives here: the browser executor never completes a purchase or
 * payment on its own authority — it parks the job at the step
 * (checkpointed on the bound browser task as pendingConfirmation),
 * and only this route, called by the signed-in customer for their
 * own job, records the confirmation that lets a later pass complete
 * exactly that step.
 *
 * The confirmation is an append-only row on the run's own event
 * ledger (invicta.browser.payment_confirmed, carrying the pending
 * step's id) — never a flag on the checkpoint — so a checkpoint
 * write can never clobber it, and the executor consumes it exactly
 * once by recording the id on the task when it resumes. Confirming
 * is idempotent: a second call for the same step answers
 * alreadyConfirmed instead of writing a second row.
 *
 * Every lookup is scoped by the session user's id, so another
 * customer's job is indistinguishable from a missing one (404).
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ runId: string }> },
) {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return NextResponse.json(
      {
        error: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Authentication verification is temporarily unavailable. Retry shortly.',
      },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = verifiedSession.user;
  if (!user?.id) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const { runId } = await params;
  const body = await request.json().catch(() => ({}));
  const confirmationId = typeof body?.confirmationId === 'string' ? body.confirmationId.trim() : '';
  if (!confirmationId) {
    return NextResponse.json({ error: 'Name the payment step you are confirming.' }, { status: 400 });
  }

  const db = await requireAdminClient();

  const { data: browserJob, error: jobError } = await db
    .from('invicta_browser_jobs')
    .select('tier, state, task_id')
    .eq('run_id', runId)
    .eq('owner_id', user.id)
    .maybeSingle();
  if (jobError) {
    return NextResponse.json({ error: 'This job could not be loaded.' }, { status: 500 });
  }
  if (!browserJob) {
    return NextResponse.json({ error: 'Studio job not found.' }, { status: 404 });
  }
  if (browserJob.tier !== 'work' || browserJob.state !== 'executing' || !browserJob.task_id) {
    return NextResponse.json(
      { error: 'This job is not waiting for a payment confirmation.' },
      { status: 409 },
    );
  }

  const { data: task, error: taskError } = await db
    .from('ai_tasks')
    .select('result_json')
    .eq('id', browserJob.task_id)
    .eq('requested_by', user.id)
    .maybeSingle();
  if (taskError) {
    return NextResponse.json({ error: 'This job could not be loaded.' }, { status: 500 });
  }
  const resultJson = (task?.result_json as Record<string, unknown> | null) ?? null;
  const pending = resultJson?.pendingConfirmation as Record<string, unknown> | undefined;
  const consumed = resultJson?.consumedConfirmations;
  const pendingMatches =
    pending &&
    pending.kind === 'payment' &&
    pending.id === confirmationId &&
    typeof pending.summary === 'string' &&
    !(Array.isArray(consumed) && consumed.includes(confirmationId));
  if (!pendingMatches) {
    return NextResponse.json(
      { error: 'That payment step is no longer waiting for your confirmation.' },
      { status: 409 },
    );
  }
  const summary = pending.summary as string;
  const url = typeof pending.url === 'string' ? pending.url : '';

  // Idempotent: the confirmation may already be on the ledger (a
  // double tap, a retried request) — answer for the row that
  // exists instead of writing a second one.
  const { data: existing } = await db
    .from('studio_run_events')
    .select('id')
    .eq('run_id', runId)
    .eq('event_type', 'invicta.browser.payment_confirmed')
    .eq('payload->>confirmation_id', confirmationId)
    .limit(1);
  if (existing && existing.length > 0) {
    return NextResponse.json({ ok: true, alreadyConfirmed: true });
  }

  const { error: insertError } = await db.from('studio_run_events').insert({
    run_id: runId,
    event_type: 'invicta.browser.payment_confirmed',
    level: 'info',
    message: `You confirmed the payment step: ${summary}`,
    payload: { confirmation_id: confirmationId, kind: 'payment', url },
  });
  if (insertError) {
    return NextResponse.json(
      { error: 'Your confirmation could not be recorded. The job is still waiting — try again.' },
      { status: 500 },
    );
  }
  return NextResponse.json({ ok: true, alreadyConfirmed: false });
}
