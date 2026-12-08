/**
 * Learner orientation completion — the write set behind the marketing
 * orientation page's server action.
 *
 * Forensic background (Dec 8, 2026): this completion used to run three
 * writes in one Promise.all — profiles, orientation_completions upsert,
 * onboarding_progress — and throw if any one errored. The
 * orientation_completions upsert targeted onConflict 'user_id', but the
 * table had NO unique constraint on user_id (only the PK on id), so the
 * upsert failed for EVERY learner, every time — after the other two
 * writes had already committed. Learners saw a raw Application Error
 * screen while both mirror stores claimed an orientation that had no
 * evidence row behind it (Kimberly Pritchett, Dec 8: profiles +
 * onboarding_progress stamped complete at 13:42:59Z, zero
 * orientation_completions rows, enrollment timestamp NULL).
 *
 * The write order here is the fail-safe: the EVIDENCE write
 * (orientation_completions) goes first and alone. If it fails, nothing
 * else is written and the caller shows a recoverable retry message — the
 * mirrors can never claim a completion that has no evidence. Only after
 * the evidence lands do the mirror writes (profiles flag,
 * onboarding_progress flag + rollup) run; if a mirror fails, the
 * completion is still true (every reader honors orientation_completions
 * via resolveOrientationStep) and a retry repairs the mirrors, because
 * every write here is idempotent.
 */

import { computeProgressRollup } from '@/lib/onboarding/step-state';
import type { ProgressDb } from '@/lib/onboarding/progress-mirror';

export interface CompleteOrientationResult {
  ok: boolean;
  isComplete: boolean;
  /** Set only when ok is false: which write stage failed. */
  stage?: 'evidence' | 'mirror';
  /** Set only when ok is false. */
  error?: string;
}

export async function completeLearnerOrientation(
  db: ProgressDb,
  userId: string,
  at?: string,
): Promise<CompleteOrientationResult> {
  const now = at ?? new Date().toISOString();

  const { data: previousProgress } = await db
    .from('onboarding_progress')
    .select('status,profile_completed,agreements_completed,handbook_acknowledged,documents_uploaded,orientation_completed')
    .eq('user_id', userId)
    .maybeSingle();
  const rollup = computeProgressRollup({
    profile_completed: previousProgress?.profile_completed,
    agreements_completed: previousProgress?.agreements_completed,
    handbook_acknowledged: previousProgress?.handbook_acknowledged,
    documents_uploaded: previousProgress?.documents_uploaded,
    orientation_completed: true,
  });
  // Completion is sticky, matching the other orientation writers.
  const wasCompleted = previousProgress?.status === 'completed';
  const isComplete = wasCompleted || rollup.isComplete;

  // 1. Evidence first. Backed by the unique index on
  // orientation_completions(user_id) added by migration
  // 20261208140000_onboarding_live_progress_reconcile.sql.
  const { error: evidenceError } = await db.from('orientation_completions').upsert(
    {
      user_id: userId,
      completed_at: now,
      orientation_type: 'learner',
    },
    { onConflict: 'user_id' },
  );
  if (evidenceError) {
    return { ok: false, isComplete: false, stage: 'evidence', error: evidenceError.message };
  }

  // 2. Mirrors. onboarding_completed on the profile is set ONLY when the
  // rollup is actually complete — the previous action set it for every
  // learner who finished orientation, whatever else was still open.
  const { error: profileError } = await db
    .from('profiles')
    .update({
      orientation_completed: true,
      orientation_completed_at: now,
      ...(isComplete
        ? { onboarding_completed: true, onboarding_completed_at: now }
        : {}),
    })
    .eq('id', userId);
  if (profileError) {
    return { ok: false, isComplete: false, stage: 'mirror', error: profileError.message };
  }

  // One row per learner with the orientation flag — the same shape the
  // step-complete handler writes.
  const { error: progressError } = await db.from('onboarding_progress').upsert(
    {
      user_id: userId,
      step: 'orientation',
      orientation_completed: true,
      orientation_completed_at: now,
      status: isComplete ? 'completed' : 'in_progress',
      is_complete: isComplete,
      current_step: rollup.currentStep,
      completed: isComplete,
      ...(rollup.isComplete && !wasCompleted ? { completed_at: now } : {}),
      updated_at: now,
    },
    { onConflict: 'user_id' },
  );
  if (progressError) {
    return { ok: false, isComplete: false, stage: 'mirror', error: progressError.message };
  }

  return { ok: true, isComplete };
}
