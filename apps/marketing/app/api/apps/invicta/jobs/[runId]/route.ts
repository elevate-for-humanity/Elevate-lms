import { INVICTA_CUSTOMER_RUN_FILTER } from '@/lib/invicta/customer-run-scope';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/apps/invicta/jobs/[runId]
 *
 * One of the signed-in customer's own studio runs in full: the run row,
 * its steps, and its event ledger — the inspectable record of the job.
 * The run lookup is scoped by BOTH the run id and the session user's id,
 * so another customer's run is indistinguishable from a missing one (404).
 */
export async function GET(
  _request: NextRequest,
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
  const db = await requireAdminClient();

  const { data: run, error } = await db
    .from('studio_runs')
    .select(
      'id, goal, command, status, preview_url, context, result, failure, cost, active_step_id, started_at, completed_at, created_at, updated_at',
    )
    .eq('id', runId)
    .eq('user_id', user.id)
    .or(INVICTA_CUSTOMER_RUN_FILTER)
    .maybeSingle();
  if (error) {
    return NextResponse.json({ error: 'This studio job could not be loaded.' }, { status: 500 });
  }
  if (!run) {
    return NextResponse.json({ error: 'Studio job not found.' }, { status: 404 });
  }

  const [{ data: steps }, { data: events }, { data: artifacts }] = await Promise.all([
    db
      .from('studio_run_steps')
      .select(
        'id, ordinal, name, specialist, tool_name, status, required, output, error, attempts, max_attempts, started_at, completed_at, created_at, updated_at',
      )
      .eq('run_id', run.id)
      .order('ordinal', { ascending: true }),
    db
      .from('studio_run_events')
      .select('id, step_id, event_type, level, message, payload, created_at')
      .eq('run_id', run.id)
      .order('id', { ascending: true })
      .limit(500),
    db
      .from('studio_run_artifacts')
      .select('id, step_id, artifact_type, name, uri, status, created_at, updated_at')
      .eq('run_id', run.id)
      .order('created_at', { ascending: true }),
  ]);

  const submittedEvent = (events ?? []).find((event) => event.event_type === 'invicta.job.submitted');
  const kind =
    (submittedEvent?.payload as Record<string, unknown> | undefined)?.job_kind === 'browser'
      ? 'browser'
      : 'studio';

  // Browser jobs: the lane's own ledger row carries the tier, and
  // the bound task's checkpoint carries a payment step parked for
  // the customer's confirmation. Both are read from the customer's
  // own rows only — the run lookup above already proved ownership,
  // and these reads are scoped by the same user id.
  let browser: {
    tier: string;
    state: string;
    vaultLoginNamed: boolean;
    pendingConfirmation: { id: string; summary: string; url: string; requestedAt: string } | null;
  } | null = null;
  if (kind === 'browser') {
    const { data: browserJob } = await db
      .from('invicta_browser_jobs')
      .select('tier, state, vault_item_id, task_id')
      .eq('run_id', run.id)
      .eq('owner_id', user.id)
      .maybeSingle();
    if (browserJob) {
      let pendingConfirmation: { id: string; summary: string; url: string; requestedAt: string } | null = null;
      if (browserJob.task_id) {
        const { data: task } = await db
          .from('ai_tasks')
          .select('result_json')
          .eq('id', browserJob.task_id)
          .eq('requested_by', user.id)
          .maybeSingle();
        const pending = (task?.result_json as Record<string, unknown> | null)?.pendingConfirmation as
          | Record<string, unknown>
          | undefined;
        const consumed = (task?.result_json as Record<string, unknown> | null)?.consumedConfirmations;
        if (
          pending &&
          pending.kind === 'payment' &&
          typeof pending.id === 'string' &&
          typeof pending.summary === 'string' &&
          typeof pending.url === 'string' &&
          typeof pending.requestedAt === 'string' &&
          !(Array.isArray(consumed) && consumed.includes(pending.id))
        ) {
          pendingConfirmation = {
            id: pending.id,
            summary: pending.summary,
            url: pending.url,
            requestedAt: pending.requestedAt,
          };
        }
      }
      browser = {
        tier: browserJob.tier === 'work' ? 'work' : 'browse',
        state: browserJob.state,
        vaultLoginNamed: Boolean(browserJob.vault_item_id),
        pendingConfirmation,
      };
    }
  }

  return NextResponse.json({
    run,
    kind,
    browser,
    steps: steps ?? [],
    events: events ?? [],
    artifacts: artifacts ?? [],
  });
}
