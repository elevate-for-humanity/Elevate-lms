/**
 * Canonical learner onboarding step state.
 *
 * Every learner checklist surface (LMS workspace/dashboard, marketing
 * onboarding hub, compliance status, admin progress views) must derive step
 * completion from THIS module so the checklist always reflects the same
 * state the completion actions write. Before this module existed, each
 * surface read a different store:
 *
 * - orientation was written to `profiles.orientation_completed` by every
 *   orientation completion action, but `onboarding_progress` had no
 *   orientation column at all, so progress-derived rollups (status,
 *   is_complete, current_step) could never see it;
 * - the program orientation video flow writes ONLY `orientation_completions`,
 *   which the LMS workspace never read — orientation could never show
 *   complete for those learners;
 * - handbook was written to `handbook_acknowledgments` by the marketing /
 *   compliance flow and to `license_agreement_acceptances` by the LMS
 *   signing flow, and each checklist read only its own store.
 *
 * Authoritative source per step (the store the completion actions write):
 * - profile:     profiles name/phone, mirrored to onboarding_progress.profile_completed
 * - agreements:  license_agreement_acceptances (canonical legal record),
 *                mirrored to onboarding_progress.agreements_completed
 * - handbook:    handbook_acknowledgments OR the handbook agreement
 *                acceptance (two surfaces record the same acknowledgment in
 *                their own legal store; both are honored — see footnote),
 *                mirrored to onboarding_progress.handbook_acknowledged
 * - documents:   enrollment_requirements statuses (live), mirrored to
 *                onboarding_progress.documents_uploaded
 * - orientation: profiles.orientation_completed, mirrored to
 *                onboarding_progress.orientation_completed;
 *                orientation_completions and program_enrollments
 *                .orientation_completed_at are honored as evidence because
 *                real completion flows write them.
 */

export const LEARNER_ONBOARDING_STEPS = [
  'profile',
  'agreements',
  'handbook',
  'documents',
  'orientation',
] as const;

export type LearnerOnboardingStepId = (typeof LEARNER_ONBOARDING_STEPS)[number];

export interface OnboardingProgressFlags {
  profile_completed?: boolean | null;
  profile_completed_at?: string | null;
  agreements_completed?: boolean | null;
  agreements_completed_at?: string | null;
  handbook_acknowledged?: boolean | null;
  handbook_acknowledged_at?: string | null;
  documents_uploaded?: boolean | null;
  documents_uploaded_at?: string | null;
  orientation_completed?: boolean | null;
  orientation_completed_at?: string | null;
}

export interface StepState {
  complete: boolean;
  completedAt: string | null;
}

function firstTimestamp(
  ...values: Array<string | null | undefined>
): string | null {
  for (const value of values) {
    if (value) return value;
  }
  return null;
}

/** Profile step: the profile record itself is the evidence; the progress flag is its mirror. */
export function resolveProfileStep(input: {
  progress?: OnboardingProgressFlags | null;
  fullName?: string | null;
  phone?: string | null;
}): StepState {
  const complete = Boolean(
    input.progress?.profile_completed || (input.fullName && input.phone),
  );
  return {
    complete,
    completedAt: complete
      ? firstTimestamp(input.progress?.profile_completed_at)
      : null,
  };
}

/**
 * Orientation step: profiles.orientation_completed is the authoritative
 * flag — every orientation completion action writes it. The
 * orientation_completions row (program video flow) and the enrollment
 * timestamp are honored as evidence so a completed orientation can never
 * read as incomplete just because one surface wrote a different store.
 */
export function resolveOrientationStep(input: {
  profileOrientationCompleted?: boolean | null;
  profileOrientationCompletedAt?: string | null;
  progress?: OnboardingProgressFlags | null;
  orientationCompletionsAt?: string | null;
  enrollmentOrientationCompletedAt?: string | null;
}): StepState {
  const complete = Boolean(
    input.profileOrientationCompleted ||
      input.progress?.orientation_completed ||
      input.orientationCompletionsAt ||
      input.enrollmentOrientationCompletedAt,
  );
  return {
    complete,
    completedAt: complete
      ? firstTimestamp(
          input.profileOrientationCompletedAt,
          input.enrollmentOrientationCompletedAt,
          input.orientationCompletionsAt,
          input.progress?.orientation_completed_at,
        )
      : null,
  };
}

/**
 * Handbook step: acknowledged when ANY of the recording stores holds the
 * acknowledgment — the handbook_acknowledgments table (marketing/compliance
 * flow), the handbook agreement acceptance (LMS signing flow), the progress
 * mirror flag, or the profile timestamp the step handler writes.
 */
export function resolveHandbookStep(input: {
  acceptanceSigned?: boolean;
  acceptanceAt?: string | null;
  acknowledgmentAt?: string | null;
  progress?: OnboardingProgressFlags | null;
  profileHandbookAcknowledgedAt?: string | null;
}): StepState {
  const complete = Boolean(
    input.acceptanceSigned ||
      input.acknowledgmentAt ||
      input.progress?.handbook_acknowledged ||
      input.profileHandbookAcknowledgedAt,
  );
  return {
    complete,
    completedAt: complete
      ? firstTimestamp(
          input.acknowledgmentAt,
          input.acceptanceAt,
          input.progress?.handbook_acknowledged_at,
          input.profileHandbookAcknowledgedAt,
        )
      : null,
  };
}

/**
 * Funding step (marketing onboarding hub only — the LMS workspace never
 * presents funding to the learner). Funding is a staff/agency record: when
 * the learner's enrollment is already state-funded AND that funding has
 * been verified on the enrollment, the learner has nothing to confirm.
 * The step reads satisfied from the enrollment evidence; the learner's own
 * confirmation (profiles.funding_confirmed) is only ever required on the
 * paths where no verified funding exists yet — self-pay included.
 *
 * The state-funded family and the prefix matching mirror
 * lib/learner/approved-paid-admission.mjs (isStateFunded /
 * hasVerifiedStateFunding) so the hub and the admission gate agree on
 * what "verified state funding" means.
 */
export function isStateFundedSource(source: string | null | undefined): boolean {
  const key = String(source ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  return ['wioa', 'wrg', 'workone', 'jri'].some(
    (code) => key === code || key.startsWith(code),
  );
}

export function hasVerifiedStateFunding(input: {
  fundingSource?: string | null;
  fundingVerified?: boolean | null;
}): boolean {
  return isStateFundedSource(input.fundingSource) && input.fundingVerified === true;
}

export interface FundingStepState extends StepState {
  /** True when the step is satisfied by verified enrollment funding rather than a learner confirmation. */
  satisfiedByVerifiedFunding: boolean;
}

export function resolveFundingStep(input: {
  profileFundingConfirmed?: boolean | null;
  enrollmentFundingSource?: string | null;
  enrollmentFundingVerified?: boolean | null;
}): FundingStepState {
  const satisfiedByVerifiedFunding = hasVerifiedStateFunding({
    fundingSource: input.enrollmentFundingSource,
    fundingVerified: input.enrollmentFundingVerified,
  });
  return {
    complete: Boolean(input.profileFundingConfirmed) || satisfiedByVerifiedFunding,
    // The learner-facing record carries no confirmation timestamp for the
    // verified-funding path (staff verified it on the enrollment), so only
    // a learner confirmation could supply one — and it has none here.
    completedAt: null,
    satisfiedByVerifiedFunding,
  };
}

export interface ProgressRollup {
  completedSteps: LearnerOnboardingStepId[];
  completedCount: number;
  /** Numbered position for onboarding_progress.current_step: how many core steps are done. */
  currentStep: number;
  /** First incomplete core step, or 'complete' when every core step is done. */
  nextStep: LearnerOnboardingStepId | 'complete';
  isComplete: boolean;
  status: 'completed' | 'in_progress';
}

/**
 * Rollup over the five core onboarding steps, computed from the
 * onboarding_progress flag columns. This is the ONLY way writers may set
 * status / is_complete / current_step, so the stored rollup can never drift
 * from the flags the checklists read.
 */
export function computeProgressRollup(
  flags: OnboardingProgressFlags,
): ProgressRollup {
  const state: Record<LearnerOnboardingStepId, boolean> = {
    profile: Boolean(flags.profile_completed),
    agreements: Boolean(flags.agreements_completed),
    handbook: Boolean(flags.handbook_acknowledged),
    documents: Boolean(flags.documents_uploaded),
    orientation: Boolean(flags.orientation_completed),
  };
  const completedSteps = LEARNER_ONBOARDING_STEPS.filter((step) => state[step]);
  const nextStep =
    LEARNER_ONBOARDING_STEPS.find((step) => !state[step]) ?? 'complete';
  const isComplete = nextStep === 'complete';
  return {
    completedSteps,
    completedCount: completedSteps.length,
    currentStep: completedSteps.length,
    nextStep,
    isComplete,
    status: isComplete ? 'completed' : 'in_progress',
  };
}
