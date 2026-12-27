import type { SupabaseClient } from '@supabase/supabase-js';
import { INVICTA_PLAY_PATH } from './play-distribution';

/**
 * Play run actions — review + notification core (Dec 27, 2026).
 *
 * Live with the Play unblock (owner ruling, Dec 27, 2026): Play
 * regulates payment, not product use, so reviewing and re-running your
 * own jobs is open product use on the Play surface.
 *
 * Review storage is append-only on the run's own event ledger
 * (studio_run_events, event_type 'invicta.job.reviewed') — no migration,
 * no new table, and the run row itself is never mutated by a review.
 * The review core is shared: the Play surface and the web Studio both
 * record through recordPlayReview, each naming its own source.
 * There is deliberately NO unique constraint on (run_id, event_type):
 * one cannot be added honestly until the migration ledger is reconciled
 * (owner-known deferral). Writes are therefore read-then-insert and
 * reads are latest-wins, so a duplicate write can never resurrect an
 * older decision.
 */

export const PLAY_REVIEW_EVENT = 'invicta.job.reviewed';
export const PLAY_RERUN_EVENT = 'invicta.play.rerun';
export const PLAY_NOTIFIED_EVENT = 'invicta.play.notified';

export type PlayReviewDecision = 'approved' | 'rejected';

/** studio_runs terminal vocabulary (lib/devstudio/studio-run-reconciler.ts
 * deriveStudioRunState + the checkpoint writer): a run is finished only
 * at 'completed' or 'failed'. Everything else is still in flight. */
export const INVICTA_TERMINAL_STATUSES = ['completed', 'failed'] as const;
export function isInvictaTerminalStatus(status: string | null | undefined): boolean {
  return status === 'completed' || status === 'failed';
}
/** A result can only be reviewed once it exists: the run completed. */
export function canReviewInvictaRun(status: string | null | undefined): boolean {
  return status === 'completed';
}
/** A re-run is a fresh admission of the same job, so it is offered only
 * for a run that ended in failure. */
export function canRerunInvictaRun(status: string | null | undefined): boolean {
  return status === 'failed';
}

export type PlayReview = { decision: PlayReviewDecision; at: string };

export function parsePlayReview(payload: unknown, createdAt: unknown): PlayReview | null {
  const record = payload as { decision?: unknown } | null;
  if (!record || (record.decision !== 'approved' && record.decision !== 'rejected')) return null;
  return { decision: record.decision, at: typeof createdAt === 'string' ? createdAt : '' };
}

/** Latest review wins. Rows must be ordered newest-first by the caller. */
export function latestPlayReview(
  rows: Array<{ payload: unknown; created_at: unknown }> | null | undefined,
): PlayReview | null {
  for (const row of rows ?? []) {
    const review = parsePlayReview(row.payload, row.created_at);
    if (review) return review;
  }
  return null;
}

/** Which surface recorded a review. The ledger text and payload name
 * the surface honestly — a decision made in the web Studio never
 * reads as one made in the Android app, or the reverse. */
export type PlayReviewSource = 'google-play' | 'web-studio';

export async function recordPlayReview(
  db: SupabaseClient<any>,
  input: { runId: string; userId: string; decision: PlayReviewDecision; source?: PlayReviewSource },
): Promise<{ recorded: boolean; duplicate: boolean }> {
  const source: PlayReviewSource = input.source ?? 'google-play';
  const { data: existing, error: readError } = await db
    .from('studio_run_events')
    .select('payload, created_at')
    .eq('run_id', input.runId)
    .eq('event_type', PLAY_REVIEW_EVENT)
    .order('created_at', { ascending: false })
    .limit(5);
  if (readError) throw readError;
  const latest = latestPlayReview(existing as Array<{ payload: unknown; created_at: unknown }>);
  if (latest?.decision === input.decision) return { recorded: false, duplicate: true };
  const { error } = await db.from('studio_run_events').insert({
    run_id: input.runId,
    event_type: PLAY_REVIEW_EVENT,
    level: 'info',
    message:
      source === 'web-studio'
        ? input.decision === 'approved'
          ? 'Customer approved this job result in the web Studio.'
          : 'Customer rejected this job result in the web Studio.'
        : input.decision === 'approved'
          ? 'Customer approved this job result from the Android app.'
          : 'Customer rejected this job result from the Android app.',
    payload: { decision: input.decision, source, user_id: input.userId },
  });
  if (error) throw error;
  return { recorded: true, duplicate: false };
}

/** The job-finished push payload. Pure so it is unit-testable without the
 * push provider stack. The URL is the Play surface itself — a tap lands
 * the customer on their activity list, never on a store or checkout. */
export function buildInvictaJobFinishedNotification(run: {
  id: string;
  goal: string;
  status: string;
}): { title: string; body: string; url: string; tag: string; data: Record<string, unknown> } {
  const finished = run.status === 'completed';
  const goal = (run.goal || 'Your Invicta job').trim().slice(0, 120);
  return {
    title: finished ? 'Your Invicta job is done' : 'Your Invicta job needs attention',
    body: finished
      ? `"${goal}" finished. Open Invicta to review the result.`
      : `"${goal}" did not finish. Open Invicta to see what happened or run it again.`,
    url: INVICTA_PLAY_PATH,
    tag: `invicta-job-${run.id}`,
    data: { runId: run.id, status: run.status },
  };
}
