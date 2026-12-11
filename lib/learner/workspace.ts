import { selectTrainingEnrollment } from '@/lib/learner/training-enrollment';
import { selectOnboardingEnrollment } from '@/lib/learner/onboarding-enrollment';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { requireAdminClient } from '@/lib/supabase/admin';
import { resolvePortalPreviewSubject } from '@/lib/admin/portal-preview';
import { getUserEnrollments, type NormalizedEnrollment } from '@/lib/enrollments/getUserEnrollments';
import { getRequiredAgreementsForProgram, type RequiredAgreement } from '@/lib/legal/requiredAgreements';
import {
  isPhotoRequirementType,
  learnerDocumentApplies,
  requirementGatesProgression,
} from '@/lib/apprenticeship/document-checklist';
import {
  resolveHandbookStep,
  resolveOrientationStep,
  resolveProfileStep,
} from '@/lib/onboarding/step-state';
import { getCredentialUploadPrograms } from '@/lib/credentials/eligible-programs';
import { resolveCredentialUploadStep } from '@/lib/credentials/credential-upload-step';

export type LearnerRequirement = {
  id: string;
  requirement_type: string;
  title: string;
  description: string | null;
  due_date: string | null;
  priority: string;
  status: string;
  evidence_url: string | null;
};

export type LearnerOnboardingStep = {
  id: string;
  title: string;
  description: string;
  href: string;
  status: 'complete' | 'in_progress' | 'missing' | 'pending_review' | 'blocked' | 'not_applicable';
  completedAt: string | null;
  blocking: boolean;
};

export type LearnerWorkspace = {
  enrollments: NormalizedEnrollment[];
  requirements: LearnerRequirement[];
  agreements: Array<RequiredAgreement & { signed: boolean; acceptedAt: string | null }>;
  onboardingSteps: LearnerOnboardingStep[];
  binder: { id: string; status: string; enrollment_id: string | null } | null;
  nextRequiredAction: LearnerOnboardingStep | null;
  credentialAlert: Pick<LearnerOnboardingStep, 'title' | 'description' | 'href'> | null;
  onboardingPercent: number;
  warnings: string[];
};

export async function loadLearnerWorkspace(userId: string, role = 'student'): Promise<LearnerWorkspace> {
  const actorDb = await createClient();
  const session = await getVerifiedUser(actorDb);
  if (session.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = session.user;
  if (!user) throw new Error('Sign in required.');
  const previewDb = await requireAdminClient();
  const preview = await resolvePortalPreviewSubject(previewDb, user.id);
  const allowed = user.id === userId || (preview.previewing && preview.userId === userId);
  if (!allowed) throw new Error('Learner workspace access denied.');
  const supabase = user.id === userId ? actorDb : previewDb;
  const warnings: string[] = [];
  const enrollmentResult = await getUserEnrollments(userId);
  if (enrollmentResult.error) warnings.push('Enrollment records could not be loaded.');

  const primaryEnrollment = selectOnboardingEnrollment(enrollmentResult.enrollments);
  const trainingEnrollment = selectTrainingEnrollment(enrollmentResult.enrollments);

  const [profileResult, progressResult, requirementResult, agreementResult, binderResult, orientationResult, handbookAckResult, credentialAttemptResult, issuedCredentialResult, credentialUploadResult] = await Promise.all([
    supabase.from('profiles').select('full_name,phone,onboarding_completed,orientation_completed,orientation_completed_at,handbook_acknowledged_at').eq('id', userId).maybeSingle(),
    // Only the step flags are selected — never the derived rollup fields
    // (status / step / current_step / completed_at). The dashboard derives
    // progress from the step evidence below; a stored derived field that
    // disagrees with the flags must not be able to override them.
    supabase.from('onboarding_progress').select('profile_completed,profile_completed_at,agreements_completed,agreements_completed_at,handbook_acknowledged,handbook_acknowledged_at,documents_uploaded,documents_uploaded_at,orientation_completed,orientation_completed_at').eq('user_id', userId).maybeSingle(),
    primaryEnrollment
      ? supabase
          .from('enrollment_requirements')
          .select('id,requirement_type,title,description,due_date,priority,status,evidence_url')
          .eq('enrollment_id', primaryEnrollment.enrollment_id)
          .order('due_date', { ascending: true, nullsFirst: false })
      : Promise.resolve({ data: [] as LearnerRequirement[], error: null }),
    supabase
      .from('license_agreement_acceptances')
      .select('agreement_type,document_version,accepted_at')
      .eq('user_id', userId),
    supabase
      .from('digital_binders')
      .select('id,status,enrollment_id')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    // Orientation evidence written by the program orientation video flow,
    // which records ONLY orientation_completions (never the profile flag).
    supabase
      .from('orientation_completions')
      .select('completed_at')
      .eq('user_id', userId)
      .eq('orientation_type', 'learner')
      .order('completed_at', { ascending: true, nullsFirst: false })
      .limit(1)
      .maybeSingle(),
    // Handbook evidence written by the marketing/compliance acknowledgment
    // flow, which records handbook_acknowledgments instead of an agreement
    // acceptance.
    supabase
      .from('handbook_acknowledgments')
      .select('acknowledged_at')
      .eq('user_id', userId)
      .order('acknowledged_at', { ascending: true })
      .limit(1)
      .maybeSingle(),
    // Credential evidence alert evidence (Elizabeth, 2026-12-09): a passed
    // credential on record with no uploaded exam-result file must surface as
    // a dashboard action. Attempts and issued credentials are the two stores
    // the platform itself treats as a pass on record; uploads are read with
    // the same learner-read policies the credential pages use.
    supabase
      .from('credential_attempts')
      .select('program_id,credential_id')
      .eq('learner_id', userId)
      .eq('passed', true),
    supabase
      .from('learner_credentials')
      .select('program_id,credential_id')
      .eq('learner_id', userId)
      .eq('status', 'active')
      .is('revoked_at', null),
    supabase
      .from('student_credential_uploads')
      .select('program_id,credential_id,upload_type,verification_status,created_at')
      .eq('user_id', userId),
  ]);

  if (profileResult.error) warnings.push('Profile status could not be loaded.');
  if (progressResult.error) warnings.push('Onboarding progress could not be loaded.');
  if (requirementResult.error) warnings.push('Enrollment requirements could not be loaded.');
  if (agreementResult.error) warnings.push('Agreement status could not be loaded.');
  if (binderResult.error) warnings.push('Digital binder status could not be loaded.');
  if (credentialAttemptResult.error || issuedCredentialResult.error || credentialUploadResult.error)
    warnings.push('Credential status could not be loaded.');

  const progress = progressResult.data;
  const signed = new Map(
    (agreementResult.data ?? []).map((row) => [
      `${row.agreement_type}:${row.document_version}`,
      row.accepted_at,
    ]),
  );
  // This loader serves the learner workspace, even when the same account's
  // primary profile role describes employment. Keep its student participation
  // requirements separate from agreements in educator/employer workspaces.
  const normalizedRole = role.trim().toLowerCase();
  const agreementRole = ['student', 'learner', 'apprentice', 'barber_apprentice', 'cosmetology_apprentice']
    .includes(normalizedRole) ? normalizedRole : 'student';
  const handbookState = resolveHandbookStep({
    acceptanceSigned: signed.has('handbook:1.0') || [...signed.keys()].some((key) => key.startsWith('handbook:')),
    acceptanceAt: [...signed.entries()].find(([key]) => key.startsWith('handbook:'))?.[1] ?? null,
    acknowledgmentAt: handbookAckResult.data?.acknowledged_at ?? null,
    progress,
    profileHandbookAcknowledgedAt: profileResult.data?.handbook_acknowledged_at ?? null,
  });
  const agreements = getRequiredAgreementsForProgram(agreementRole, primaryEnrollment?.program_slug).map((agreement) => {
    const acceptanceSigned = signed.has(`${agreement.type}:${agreement.version}`);
    const acceptanceAt = signed.get(`${agreement.type}:${agreement.version}`) ?? null;
    // The handbook step is recorded by two surfaces into two legal stores
    // (agreement acceptance in the LMS, handbook_acknowledgments in the
    // marketing/compliance flow). Honor both so the checklist agrees with
    // whichever surface the learner actually used.
    if (agreement.type === 'handbook') {
      return {
        ...agreement,
        signed: acceptanceSigned || handbookState.complete,
        acceptedAt: acceptanceAt ?? handbookState.completedAt,
      };
    }
    return { ...agreement, signed: acceptanceSigned, acceptedAt: acceptanceAt };
  });
  // Funding authorization is an agency/admin record, never a learner upload.
  // Keep it out of learner onboarding so WIOA/ITA amounts and funding evidence
  // cannot be exposed or used as a learner-facing completion blocker. The
  // shared funding-family set (dashboard scoping fix, 2026-12-02) replaces
  // the old 3-string denylist, which let funding-flavored types such as
  // 'eligibility' and 'income_verification' leak into the learner view.
  // Agency items stay staff-tracked in Admin for funded enrollments; they
  // are hidden from learners on every funding path.
  const configuredRequirements = (requirementResult.data ?? []) as LearnerRequirement[];
  const requirements = configuredRequirements.filter(
    (row) => row.status !== 'not_applicable' && learnerDocumentApplies(row.requirement_type, {
      programSlug: primaryEnrollment?.program_slug, fundingDocumentsApply: false,
    }) &&
      // Retired universally by owner policy; keep database evidence/history.
      !(row.requirement_type === 'program' && row.title?.trim().toLowerCase() === 'learner intake confirmation'),
  );
  // Owner policy (Dec 7, 2026): the photo ID / selfie item stays on the
  // checklist as an outstanding to-do, but it never gates progression —
  // only non-photo requirements can hold the documents step (or become
  // the learner's next required action). The photo row is NOT removed
  // from `requirements` and is never marked verified here.
  const gatingRequirements = requirements.filter(requirementGatesProgression);
  const missingRequirements = gatingRequirements.filter((row) =>
    !['completed', 'verified', 'not_applicable'].includes(row.status),
  );
  const pendingRequirements = gatingRequirements.filter((row) => row.status === 'completed');
  const photoOutstanding = requirements.some(
    (row) => isPhotoRequirementType(row.requirement_type) &&
      !['completed', 'verified', 'not_applicable'].includes(row.status),
  );
  const documentsUnavailable = !primaryEnrollment || Boolean(requirementResult.error);
  const documentsUnconfigured = configuredRequirements.length === 0;
  const profileState = resolveProfileStep({
    progress,
    fullName: profileResult.data?.full_name,
    phone: profileResult.data?.phone,
  });
  const profileComplete = profileState.complete;
  // Orientation derives ONLY from step evidence: the profile flag, the
  // progress flag, an orientation_completions completion timestamp, or the
  // enrollment timestamp the LMS orientation action writes. There is no
  // fallback to the stored derived fields (status/current_step): a stale
  // 'completed' status once marked orientation done for a learner who had
  // never done it (the flag had been set by a data backfill, then cleared —
  // the derived status was not).
  const enrollmentOrientationCompletedAt =
    enrollmentResult.enrollments
      .map((enrollment) => enrollment.orientation_completed_at)
      .filter((value): value is string => Boolean(value))
      .sort()[0] ?? null;
  const orientationState = resolveOrientationStep({
    profileOrientationCompleted: profileResult.data?.orientation_completed,
    profileOrientationCompletedAt: profileResult.data?.orientation_completed_at,
    progress,
    orientationCompletionsAt: orientationResult.data?.completed_at ?? null,
    enrollmentOrientationCompletedAt,
  });
  const orientationComplete = orientationState.complete;
  const orientationCompletedAt = orientationState.completedAt;

  const onboardingSteps: LearnerOnboardingStep[] = [
    { id: 'profile', title: 'Complete your profile', description: 'Confirm your name and contact information.', href: '/lms/profile', status: profileComplete ? 'complete' : 'missing', completedAt: progress?.profile_completed_at ?? null, blocking: true },
    { id: 'documents', title: 'Submit required documents', description: documentsUnavailable ? 'Required documents could not be determined for this enrollment.' : documentsUnconfigured ? 'Program staff are setting up the document checklist.' : missingRequirements.length > 0 ? `${missingRequirements.length} requirement${missingRequirements.length === 1 ? '' : 's'} still need attention.` : photoOutstanding ? 'Your required documents are complete. Your photo is still requested — it will not hold up your training.' : `${missingRequirements.length} requirement${missingRequirements.length === 1 ? '' : 's'} still need attention.`, href: '/lms/documents', status: documentsUnavailable || documentsUnconfigured ? 'blocked' : missingRequirements.length > 0 ? 'missing' : pendingRequirements.length > 0 ? 'pending_review' : 'complete', completedAt: progress?.documents_uploaded_at ?? null, blocking: true },
    ...agreements.map((agreement) => ({ id: `agreement:${agreement.type}`, title: agreement.title, description: agreement.description, href: agreement.type === 'handbook' ? '/lms/handbook' : '/lms/agreements', status: agreement.signed ? 'complete' as const : 'missing' as const, completedAt: agreement.acceptedAt, blocking: true })),
    { id: 'orientation', title: 'Complete learner orientation', description: 'Review how training, support, progress, and credentials work.', href: '/lms/orientation', status: orientationComplete ? 'complete' : 'missing', completedAt: orientationCompletedAt, blocking: true },
    { id: 'course_assignment', title: 'Confirm course assignment', description: trainingEnrollment ? 'Your program or course assignment is recorded.' : 'A course or external-provider assignment has not been connected yet.', href: '/lms/courses', status: trainingEnrollment ? 'complete' : 'blocked', completedAt: null, blocking: true },
    {
      id: 'course_access',
      title: 'Course materials access',
      description:
        trainingEnrollment?.continue_url && trainingEnrollment.continue_url !== '/lms/dashboard'
          ? 'Your training destination is available.'
          : 'Curriculum materials will unlock once orientation and document verification are complete.',
      href: '/lms/courses',
      status:
        trainingEnrollment?.continue_url && trainingEnrollment.continue_url !== '/lms/dashboard'
          ? 'complete'
          : 'in_progress',
      completedAt: null,
      blocking: false,
    },
  ];

  // Credential evidence alert (Elizabeth, 2026-12-09): appended after every
  // onboarding step so it becomes the learner's next required action only
  // once onboarding itself is complete — a student who passed a credential
  // sees "Upload your earned credential" on the dashboard until the
  // exam-result file lands, and the step completes when it does. The step
  // exists only for learners with a pass on record, and only when the
  // credential stores could actually be read: never alert from unreadable
  // data. Like every workspace step it gates nothing functionally — it
  // drives the dashboard/onboarding next-action surfaces only.
  const credentialReadsFailed = Boolean(
    credentialAttemptResult.error || issuedCredentialResult.error || credentialUploadResult.error,
  );
  // Passes whose own program_id is null (both stores allow it) are attributed
  // through the platform's credential→program mapping so they still alert.
  // The mapping is a catalog read (pc_read policy); if it cannot be read, the
  // step is skipped like any other unreadable credential store.
  const credentialProgramMap: Record<string, string[]> = {};
  let credentialMapFailed = false;
  if (!credentialReadsFailed) {
    const unmappedCredentialIds = [
      ...new Set(
        [...(credentialAttemptResult.data ?? []), ...(issuedCredentialResult.data ?? [])]
          .filter((record) => !record.program_id && record.credential_id)
          .map((record) => record.credential_id as string),
      ),
    ];
    if (unmappedCredentialIds.length) {
      const { data: mappings, error: mappingError } = await supabase
        .from('program_credentials')
        .select('credential_id,program_id,is_primary')
        .in('credential_id', unmappedCredentialIds);
      if (mappingError) {
        credentialMapFailed = true;
        warnings.push('Credential status could not be loaded.');
      } else {
        for (const mapping of mappings ?? []) {
          const candidates = credentialProgramMap[mapping.credential_id] ??= [];
          if (candidates.includes(mapping.program_id)) continue;
          if (mapping.is_primary) candidates.unshift(mapping.program_id);
          else candidates.push(mapping.program_id);
        }
      }
    }
  }
  let credentialAlert: LearnerWorkspace['credentialAlert'] = null;
  if (!credentialReadsFailed && !credentialMapFailed &&
      (credentialAttemptResult.data?.length || issuedCredentialResult.data?.length)) {
    const { programs, error } = await getCredentialUploadPrograms(previewDb, userId);
    if (error) warnings.push('Credential upload eligibility could not be fully verified.');
    const eligibleProgramIds = new Set(programs.map(program => program.id));
    const credentialStep = resolveCredentialUploadStep({
      passedAttempts: credentialAttemptResult.data ?? [],
      issuedCredentials: issuedCredentialResult.data ?? [],
      uploads: credentialUploadResult.data ?? [],
      credentialPrograms: credentialProgramMap,
      eligibleProgramIds,
    });
    if (credentialStep.outstandingProgramIds.length) {
      const uploadProgram = programs.find(program => credentialStep.outstandingProgramIds.includes(program.id));
      credentialAlert = uploadProgram
        ? {
          title: 'Upload your earned credential',
          description: `Your passed credential for ${uploadProgram.label} is on record. Upload your exam-result evidence.`,
          href: '/lms/certification/upload',
        }
        : {
          title: 'Get help submitting credential evidence',
          description: 'Your passed credential is on record. Contact learner support for help submitting the evidence.',
          href: '/lms/support',
        };
    }
  }

  const completed = onboardingSteps.filter((step) => step.status === 'complete').length;
  const nextRequiredAction = onboardingSteps.find((step) => step.blocking && step.status !== 'complete') ?? null;

  return {
    enrollments: enrollmentResult.enrollments,
    requirements,
    agreements,
    onboardingSteps,
    binder: binderResult.data ?? null,
    nextRequiredAction,
    credentialAlert,
    onboardingPercent: onboardingSteps.length ? Math.round((completed / onboardingSteps.length) * 100) : 0,
    warnings,
  };
}
