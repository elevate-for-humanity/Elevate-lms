/**
 * onboarding_progress mirror stamping for writers that record onboarding
 * evidence in a step's authoritative store WITHOUT going through the
 * step-complete handler.
 *
 * Why this exists: every agreement/handbook recording in both apps funnels
 * through lib/legal/recordAgreementAcceptance, which writes ONLY
 * license_agreement_acceptances. The LMS signing flow (AgreementAcceptance
 * Button → /api/onboarding/accept-agreement) never calls the step-complete
 * handler afterwards, so the onboarding_progress mirror flags
 * (agreements_completed / handbook_acknowledged) were never set for LMS
 * signers — while compliance (lib/compliance/enforcement) and the
 * step-complete email read ONLY those flags. The learner had signed; half
 * the platform said they had not. The marketing pages papered over this
 * with a second, unchecked fetch to /api/onboarding/complete-step.
 *
 * stampOnboardingProgressMirror is the one place those writers converge:
 * it sets the step flag(s) on the single progress row, stamps the profile
 * mirror timestamp the step-complete handler writes, and recomputes the
 * derived rollup (status / is_complete / current_step / completed) from
 * the flags via computeProgressRollup — the same derivation every other
 * writer uses, with the same sticky-completion rule — so the stored
 * derived fields can never again contradict the step flags after a write.
 */

import { logger } from '@/lib/logger';
import {
  computeProgressRollup,
  type OnboardingProgressFlags,
} from '@/lib/onboarding/step-state';

/** Roles whose onboarding is tracked by the learner checklist steps. */
export const LEARNER_ONBOARDING_ROLES = [
  'student',
  'learner',
  'apprentice',
  'barber_apprentice',
  'cosmetology_apprentice',
] as const;

export function isLearnerOnboardingRole(role: string | null | undefined): boolean {
  return Boolean(
    role && (LEARNER_ONBOARDING_ROLES as readonly string[]).includes(role),
  );
}

/**
 * Agreement types that map onto a core onboarding step. Only these two
 * legal records ARE onboarding steps; every other agreement type
 * (ferpa, data_sharing, mou, staff/employer/holder agreements, …) is a
 * standalone legal record with no checklist mirror.
 */
export function agreementTypeToOnboardingStep(
  agreementType: string,
): 'agreements' | 'handbook' | null {
  if (agreementType === 'enrollment') return 'agreements';
  if (agreementType === 'handbook') return 'handbook';
  return null;
}

// Structural minimum of the Supabase client surface this helper uses, so
// it can be called with the session client, the admin client, or the
// client a route already holds — the same posture as
// recordAgreementAcceptance's injected client.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ProgressDb = { from: (table: string) => any };

export interface OnboardingMirrorStampResult {
  stamped: boolean;
  isComplete: boolean;
}

const FLAG_COLUMNS =
  'status, profile_completed, agreements_completed, handbook_acknowledged, documents_uploaded, orientation_completed';

/**
 * Set one core step's flag on the learner's onboarding_progress row (and
 * the profile mirror the step-complete handler maintains), then recompute
 * the derived rollup from the merged flags.
 *
 * Flags are sticky: this only ever sets a flag true, never clears one.
 * Completion is sticky: a row already marked completed is never
 * downgraded, matching the step-complete handler and orientation actions.
 *
 * A mirror failure never throws: the caller's authoritative record (the
 * legal acceptance, the handbook acknowledgment) has already been saved
 * and must not be reported as failed because its mirror lagged. The
 * failure is logged, and readers that honor the authoritative stores
 * (the learner workspace) still show the truth.
 */
export async function stampOnboardingProgressMirror(
  db: ProgressDb,
  input: {
    userId: string;
    role?: string | null;
    step: 'agreements' | 'handbook';
    at?: string;
  },
): Promise<OnboardingMirrorStampResult> {
  const now = input.at ?? new Date().toISOString();
  try {
    const { data: existing, error: readError } = await db
      .from('onboarding_progress')
      .select(FLAG_COLUMNS)
      .eq('user_id', input.userId)
      .maybeSingle();
    if (readError) throw new Error(readError.message);

    const previous = (existing ?? {}) as OnboardingProgressFlags & {
      status?: string | null;
    };
    const merged: OnboardingProgressFlags = {
      profile_completed: previous.profile_completed,
      agreements_completed:
        previous.agreements_completed || input.step === 'agreements',
      handbook_acknowledged:
        previous.handbook_acknowledged || input.step === 'handbook',
      documents_uploaded: previous.documents_uploaded,
      orientation_completed: previous.orientation_completed,
    };
    const rollup = computeProgressRollup(merged);
    const wasCompleted = previous.status === 'completed';
    const isComplete = wasCompleted || rollup.isComplete;

    const { error: writeError } = await db.from('onboarding_progress').upsert(
      {
        user_id: input.userId,
        ...(input.role ? { role: input.role } : {}),
        // The flag's timestamp is set when the flag first becomes true;
        // re-stamping an already-true flag (a healed re-sign) must not
        // move the recorded completion time.
        ...(input.step === 'agreements'
          ? {
              agreements_completed: true,
              ...(previous.agreements_completed
                ? {}
                : { agreements_completed_at: now }),
            }
          : {
              handbook_acknowledged: true,
              ...(previous.handbook_acknowledged
                ? {}
                : { handbook_acknowledged_at: now }),
            }),
        status: isComplete ? 'completed' : 'in_progress',
        is_complete: isComplete,
        current_step: rollup.currentStep,
        completed: isComplete,
        ...(rollup.isComplete && !wasCompleted ? { completed_at: now } : {}),
        updated_at: now,
      },
      { onConflict: 'user_id' },
    );
    if (writeError) throw new Error(writeError.message);

    // Profile mirrors, matching the step-complete handler exactly:
    // agreements -> agreements_signed_at, handbook -> handbook_acknowledged_at,
    // and full completion -> onboarding_completed. The step timestamp is
    // written when the step first completes, like the flag timestamp above.
    const newlyStamped =
      input.step === 'agreements'
        ? !previous.agreements_completed
        : !previous.handbook_acknowledged;
    const profileUpdates: Record<string, unknown> = { updated_at: now };
    if (input.step === 'agreements' && newlyStamped) {
      profileUpdates.agreements_signed_at = now;
    }
    if (input.step === 'handbook' && newlyStamped) {
      profileUpdates.handbook_acknowledged_at = now;
    }
    if (isComplete) {
      profileUpdates.onboarding_completed = true;
      profileUpdates.onboarding_completed_at = now;
    }
    const { error: profileError } = await db
      .from('profiles')
      .update(profileUpdates)
      .eq('id', input.userId);
    if (profileError) throw new Error(profileError.message);

    return { stamped: true, isComplete };
  } catch (error) {
    logger.error(
      '[onboarding] progress mirror stamp failed',
      error instanceof Error ? error : undefined,
    );
    return { stamped: false, isComplete: false };
  }
}
