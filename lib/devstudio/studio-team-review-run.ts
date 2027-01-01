import 'server-only';
import { logger } from '@/lib/logger';
import { createHash, randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { runOwnedTeamReview } from './owned-team-review';

type Review = Awaited<ReturnType<typeof runOwnedTeamReview>>;
type ReviewRun = {
  id: string;
  status: string;
  started_at: string;
  context: { attempt?: number; lease?: string };
  result: Partial<Review>;
};
export class StudioTeamReviewBusy extends Error {}
export class StudioTeamReviewLimit extends Error {}
// Four specialists and the synthesis may each recover from one interruption.
const maxAttempts = 5;
const leaseMs = 300_000;
const projection = 'id,status,started_at,context,result';

function hasAnswer(review: Partial<Review>): review is Review {
  return (
    typeof review?.content === 'string' &&
    !!review.content.trim() &&
    Array.isArray(review.roles) &&
    Array.isArray(review.contributions) &&
    typeof review.complete === 'boolean'
  );
}

/** The natural key is server-derived. A replay cannot charge another actor's
 * owned-model capacity or turn the same brief into a second concurrent job. */
export async function getOrRunStudioTeamReview(
  db: SupabaseClient,
  input: {
    actorId: string;
    organizationId: string | null;
    conversationId?: string;
    submissionId?: string;
    brief: string;
    signal: AbortSignal;
  },
): Promise<{ runId: string; review: Review }> {
  const { actorId, organizationId, conversationId, brief, signal, submissionId } = input;
  const key =
    'owned-team-review:' +
    createHash('sha256')
      .update(
        JSON.stringify([
          actorId,
          organizationId,
          conversationId ?? null,
          submissionId ?? null,
          brief,
        ]),
      )
      .digest('hex');
  const lease = randomUUID();
  const context = { mode: 'owned-team-review', attempt: 1, lease };
  const runValues = {
    status: 'executing',
    started_at: new Date().toISOString(),
    completed_at: null,
    context,
  };
  const claimed = await db
    .from('studio_owned_team_review_runs')
    .insert({
      ...runValues,
      user_id: actorId,
      organization_id: organizationId,
      conversation_id: conversationId ?? null,
      command: brief,
      goal: brief,
      idempotency_key: key,
    })
    .select(projection)
    .single();
  let row = claimed.data as ReviewRun | null;
  let previous: Review | undefined;
  if (claimed.error) {
    if (claimed.error.code !== '23505') throw new Error('Team review reservation unavailable');
    const byOwner = db
      .from('studio_owned_team_review_runs')
      .select(projection)
      .eq('user_id', actorId)
      .eq('idempotency_key', key);
    const existing = await (
      organizationId
        ? byOwner.eq('organization_id', organizationId)
        : byOwner.is('organization_id', null)
    ).single();
    if (existing.error || !existing.data) throw new Error('Team review receipt unavailable');
    const saved = existing.data as ReviewRun;
    if (hasAnswer(saved.result)) previous = saved.result;
    if (saved.status === 'completed' && previous?.complete)
      return { runId: saved.id, review: previous };
    if (saved.status === 'executing' && Date.now() - Date.parse(saved.started_at) < leaseMs) {
      throw new StudioTeamReviewBusy('This team review is in progress.');
    }
    const attempt = saved.context.attempt;
    if (typeof attempt !== 'number' || !Number.isSafeInteger(attempt) || attempt < 1 || !saved.context.lease) {
      throw new Error('This team review needs an operator to inspect its original run.');
    }
    if (attempt >= maxAttempts)
      throw new StudioTeamReviewLimit('The review reached its retry limit. Its saved drafts remain on the original run. Start a new review to continue.');
    const recover = db
      .from('studio_owned_team_review_runs')
      .update({ ...runValues, context: { ...context, attempt: attempt + 1 } })
      .eq('user_id', actorId)
      .eq('id', saved.id)
      .eq('status', saved.status)
      .eq('context->>lease', saved.context.lease);
    const next = await (
      organizationId
        ? recover.eq('organization_id', organizationId)
        : recover.is('organization_id', null)
    )
      .select(projection)
      .maybeSingle();
    if (next.error) throw new Error('Team review recovery unavailable');
    if (!next.data)
      throw new StudioTeamReviewBusy('This team review changed. Check its existing run.');
    row = next.data as ReviewRun;
  }
  if (!row?.id) throw new Error('Team review reservation unavailable');
  const runId = row.id;
  const persist = (values: Record<string, unknown>) => {
    const owned = db
      .from('studio_owned_team_review_runs')
      .update(values)
      .eq('id', runId)
      .eq('user_id', actorId)
      .eq('context->>lease', lease)
      .eq('status', 'executing');
    return (
      organizationId
        ? owned.eq('organization_id', organizationId)
        : owned.is('organization_id', null)
    )
      .select('id')
      .maybeSingle();
  };
  let review: Review;
  try {
    review = await runOwnedTeamReview({
      brief,
      actorId,
      signal,
      correlationId: runId,
      previous,
      onContribution: async (contributions) => {
        const result: Review = {
          complete: false,
          contributions,
          roles: contributions.map((draft) => draft.role),
          content:
            'Saved role contributions. The combined review is pending.\n\n' +
            contributions.map((draft) => draft.role + '\n' + draft.content).join('\n\n'),
        };
        const saved = await persist({ result });
        if (saved.error || !saved.data) throw new Error('Could not save the owned role receipt.');
      },
    });
    if (!hasAnswer(review)) throw new Error('No owned review response');
  } catch (cause) {
    try {
      const blocked = { status: 'blocked', failure: { type: 'owned_team_review_incomplete' } };
      let saved = await persist(blocked);
      if (saved.error) saved = await persist(blocked);
      if (saved.error || !saved.data)
        logger.warn('Owned team review failure checkpoint was not confirmed', { runId });
    } catch {
      logger.warn('Owned team review failure checkpoint was unavailable', { runId });
    }
    throw new Error('The owned team review could not complete.', { cause });
  }
  const written = await persist({
    status: review.complete ? 'completed' : 'blocked',
    result: review,
    failure: null,
    completed_at: review.complete ? new Date().toISOString() : null,
  });
  if (written.error || !written.data)
    throw new Error('Team review completion could not be confirmed.');
  return { runId, review };
}
