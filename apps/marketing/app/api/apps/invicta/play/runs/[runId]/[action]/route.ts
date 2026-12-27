import { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { siteUrls } from '@/lib/utils/site-urls';
import { INVICTA_CUSTOMER_RUN_FILTER } from '@/lib/invicta/customer-run-scope';
import {
  playActionsEnabled,
  type InvictaPlayRunAction,
} from '@/lib/invicta/play-distribution';
import {
  PLAY_RERUN_EVENT,
  canRerunInvictaRun,
  canReviewInvictaRun,
  recordPlayReview,
} from '@/lib/invicta/play-review';
import { directInvictaJob, type DirectInvictaJobResult } from '@/lib/invicta/direct-job';
import {
  isInvictaIntensity,
  isInvictaModelId,
  type InvictaIntensity,
  type InvictaModelId,
} from '@/lib/invicta/model-catalog';
import { isInvictaEnvironmentId, type InvictaEnvironmentId } from '@/lib/invicta/environments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const json = (value: unknown, status = 200) =>
  NextResponse.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });

/**
 * POST /api/apps/invicta/play/runs/[runId]/[action]
 * action: approve | reject | rerun
 *
 * Post-approval Play actions (prepared Dec 27, 2026). The route exists in
 * the build from the day it lands, but the FIRST check is the
 * INVICTA_PLAY_ACTIONS flag: while it is off — every environment, until
 * approval day — the route refuses with 403 and the middleware guard
 * independently blocks Play-referred calls to it, so the submitted app's
 * behavior is identical to today. Every action is scoped to the
 * signed-in customer's OWN runs, verified the same way the Play activity
 * read verifies them (customer run filter + the run's own
 * invicta.job.submitted ledger event): another customer's run is
 * indistinguishable from a missing one (404).
 *
 * approve / reject record the customer's decision as an append-only
 * 'invicta.job.reviewed' event on the run (see lib/invicta/play-review).
 * A rejection records the decision only — no refund, charge or re-run is
 * implied, because no such policy exists in the platform today.
 *
 * rerun admits the SAME job again through directInvictaJob — the
 * canonical customer admission — with the original run's goal and its
 * recorded model/intensity/environment selection. Charging is whatever
 * that admission charges for a new job of the same kind (a fresh
 * admission at the catalog rate; a job that parks waiting for a
 * workspace connection is charged nothing while it waits). There is no
 * separate Play retry price and none is invented here. Browser jobs
 * cannot be re-run from Play: their target context was never recorded
 * on the run, so the route says so (409) instead of guessing it.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ runId: string; action: string }> },
) {
  if (!playActionsEnabled()) {
    return json({ error: 'This action is not available in the Android app.' }, 403);
  }
  const { runId, action } = await params;
  if (!UUID_PATTERN.test(runId) || !['approve', 'reject', 'rerun'].includes(action)) {
    return json({ error: 'Unknown Play action.' }, 404);
  }
  const verb = action as InvictaPlayRunAction;

  const origin = request.headers.get('origin');
  if (!origin || (origin !== new URL(siteUrls.site).origin && origin !== request.nextUrl.origin)) {
    return json({ error: 'Request origin could not be verified.' }, 403);
  }
  const limit = await applyRateLimit(request, 'strict');
  if (limit) return limit;

  const supabase = await createClient();
  const session = await getVerifiedUser(supabase);
  if (session.status === 'verification_unavailable') {
    return json({ error: 'Sign-in verification is temporarily unavailable.' }, 503);
  }
  if (!session.user) return json({ error: 'Sign in first.' }, 401);
  const user = session.user;
  const db = (await requireAdminClient()) as SupabaseClient<any>;

  const { data: run, error: runError } = await db
    .from('studio_runs')
    .select('id, goal, status')
    .eq('id', runId)
    .eq('user_id', user.id)
    .or(INVICTA_CUSTOMER_RUN_FILTER)
    .maybeSingle();
  if (runError) return json({ error: 'This job could not be verified.' }, 503);
  if (!run) return json({ error: 'Studio job not found.' }, 404);
  const { data: submitted } = await db
    .from('studio_run_events')
    .select('payload')
    .eq('run_id', runId)
    .eq('event_type', 'invicta.job.submitted')
    .limit(1);
  if (!submitted?.length) return json({ error: 'Studio job not found.' }, 404);
  const submission = (submitted[0].payload as Record<string, unknown> | null) ?? {};

  if (verb === 'approve' || verb === 'reject') {
    if (!canReviewInvictaRun(run.status)) {
      return json({ error: 'Only a finished job can be reviewed.' }, 409);
    }
    try {
      const result = await recordPlayReview(db, {
        runId,
        userId: user.id,
        decision: verb === 'approve' ? 'approved' : 'rejected',
      });
      return json({ ok: true, decision: verb === 'approve' ? 'approved' : 'rejected', ...result });
    } catch {
      return json({ error: 'Your review could not be recorded. Please try again.' }, 503);
    }
  }

  // rerun
  if (!canRerunInvictaRun(run.status)) {
    return json({ error: 'Only a failed job can be run again.' }, 409);
  }
  const kind = submission.job_kind === 'browser' ? 'browser' : 'studio';
  if (kind === 'browser') {
    return json(
      {
        error:
          'This browser job cannot be re-run from the Android app because its target was not recorded on the job. Re-run it from the Studio on the web.',
        code: 'PLAY_RERUN_TARGET_UNRECORDED',
      },
      409,
    );
  }
  const result = await directInvictaJob(db, user.id, {
    goal: run.goal,
    kind,
    model: isInvictaModelId(submission.model) ? (submission.model as InvictaModelId) : null,
    intensity: isInvictaIntensity(submission.intensity)
      ? (submission.intensity as InvictaIntensity)
      : null,
    environment: isInvictaEnvironmentId(submission.environment)
      ? (submission.environment as InvictaEnvironmentId)
      : null,
    requestId: request.headers.get('Idempotency-Key'),
  });
  if (!result.ok) {
    const failure = result as Extract<DirectInvictaJobResult, { ok: false }>;
    return json(
      {
        error: failure.error,
        code: failure.code,
        waiting: failure.waiting ?? false,
        runId: failure.runId ?? null,
        missingConnections: failure.missingConnections ?? null,
      },
      failure.status,
    );
  }
  await db
    .from('studio_run_events')
    .insert({
      run_id: result.runId,
      event_type: PLAY_RERUN_EVENT,
      level: 'info',
      message: 'Job re-run from the Android app.',
      payload: { source_run_id: runId, source: 'google-play', credit_cost: result.creditCost },
    })
    .then(undefined, () => undefined);
  return json(
    { ok: true, runId: result.runId, kind: result.kind, creditCost: result.creditCost, creditBalance: result.creditBalance },
    201,
  );
}
