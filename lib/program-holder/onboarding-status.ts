import { holderHasSignedMou } from './mou-signatures';
import { isApprovedDocument } from './document-review';
import { requiredProgramHolderDocuments } from './document-requirements';
/**
 * PROGRAM HOLDER ONBOARDING STATUS
 *
 * Single source of truth for program holder onboarding completion.
 * Used by middleware, layouts, and API routes to enforce gating.
 */

import { siteUrls } from '@/lib/utils/site-urls';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

/**
 * Approved program-holder statuses. `approved_pending_mou` means the application
 * is approved and only the MOU signature is outstanding — the holder IS approved.
 * Use this everywhere a holder's approval is checked, so an approved holder never
 * shows as still awaiting approval. (Previously the Compliance item in
 * components/program-holder/ProgramHolderWorkspaceView.tsx only accepted
 * `active`/`approved`, so an approved holder awaiting MOU signature showed
 * "Program-holder approval" as outstanding.)
 */
export function isApprovedProgramHolderStatus(status: unknown, approvedAt: unknown): boolean {
  return (
    ['approved', 'active', 'approved_pending_mou'].includes(String(status || '')) &&
    Boolean(approvedAt)
  );
}

export interface ProgramHolderOnboardingStatus {
  // Authentication
  isAuthenticated: boolean;
  userId: string | null;

  // Role & Approval
  isProgramHolder: boolean;
  isApproved: boolean;
  approvedAt: string | null;

  // Onboarding Steps
  mouSigned: boolean;
  mouSignedAt: string | null;
  handbookAcknowledged: boolean;
  handbookAcknowledgedAt: string | null;
  rightsAcknowledged: boolean;
  rightsAcknowledgedAt: string | null;
  requiredDocsComplete: boolean;
  requiredDocsList: string[];

  // Computed
  onboardingComplete: boolean;
  nextStepRoute: string | null;
  nextStepLabel: string | null;

  // Progress
  completedSteps: number;
  totalSteps: number;
  progressPercentage: number;
}

/**
 * Get program holder onboarding status
 *
 * @param userId - User ID to check (optional, uses current session if not provided)
 * @returns Onboarding status object
 */
export async function getProgramHolderOnboardingStatus(
  userId?: string,
): Promise<ProgramHolderOnboardingStatus> {
  const supabase = await createClient();

  // Get current user if not provided
  let currentUserId = userId;
  if (!currentUserId) {
    const session = await getVerifiedUser(supabase);
    const user = session.user;
    currentUserId = user?.id || null;
  }

  // Default status (not authenticated)
  if (!currentUserId) {
    return {
      isAuthenticated: false,
      userId: null,
      isProgramHolder: false,
      isApproved: false,
      approvedAt: null,
      mouSigned: false,
      mouSignedAt: null,
      handbookAcknowledged: false,
      handbookAcknowledgedAt: null,
      rightsAcknowledged: false,
      rightsAcknowledgedAt: null,
      requiredDocsComplete: false,
      requiredDocsList: [],
      onboardingComplete: false,
      nextStepRoute: '/login',
      nextStepLabel: 'Login',
      completedSteps: 0,
      totalSteps: 5,
      progressPercentage: 0,
    };
  }

  // Check role
  const { data: profile } = await supabase
    .from('profiles')
    .select('role,program_holder_id')
    .eq('id', currentUserId)
    .maybeSingle();

  const isProgramHolder = ['program_holder', 'programholder', 'site_coordinator'].includes(String(profile?.role || ''));

  if (!isProgramHolder) {
    return {
      isAuthenticated: true,
      userId: currentUserId,
      isProgramHolder: false,
      isApproved: false,
      approvedAt: null,
      mouSigned: false,
      mouSignedAt: null,
      handbookAcknowledged: false,
      handbookAcknowledgedAt: null,
      rightsAcknowledged: false,
      rightsAcknowledgedAt: null,
      requiredDocsComplete: false,
      requiredDocsList: [],
      onboardingComplete: false,
      nextStepRoute: `${siteUrls.apply}/program-holder`,
      nextStepLabel: 'Apply as Program Holder',
      completedSteps: 0,
      totalSteps: 5,
      progressPercentage: 0,
    };
  }

  // Check approval status and program type
  const { data: programHolder } = await supabase
    .from('program_holders')
    .select('id, status, approved_at, mou_type, mou_status, mou_holder_signed_at, features')
    .eq(profile?.program_holder_id ? 'id' : 'user_id', profile?.program_holder_id || currentUserId)
    .maybeSingle();

  const isApproved = isApprovedProgramHolderStatus(programHolder?.status, programHolder?.approved_at);

  if (!isApproved) {
    return {
      isAuthenticated: true,
      userId: currentUserId,
      isProgramHolder: true,
      isApproved: false,
      approvedAt: null,
      mouSigned: false,
      mouSignedAt: null,
      handbookAcknowledged: false,
      handbookAcknowledgedAt: null,
      rightsAcknowledged: false,
      rightsAcknowledgedAt: null,
      requiredDocsComplete: false,
      requiredDocsList: [],
      onboardingComplete: false,
      nextStepRoute: '/program-holder/onboarding',
      nextStepLabel: 'Awaiting Approval',
      completedSteps: 0,
      totalSteps: 5,
      progressPercentage: 0,
    };
  }

  // Check MOU signed. 'countersigned' is the legacy value the admin
  // countersign page wrote before it was aligned to 'fully_executed';
  // records already stamped with it are signed and must read as signed.
  const mouSigned = Boolean(programHolder && holderHasSignedMou(programHolder)) && ['signed','fully_executed','countersigned'].includes(String(programHolder.mou_status || 'signed'));
  const mouSignedAt = programHolder?.mou_holder_signed_at || null;

  if (!mouSigned) {
    return {
      isAuthenticated: true,
      userId: currentUserId,
      isProgramHolder: true,
      isApproved: true,
      approvedAt: programHolder?.approved_at || null,
      mouSigned: false,
      mouSignedAt: null,
      handbookAcknowledged: false,
      handbookAcknowledgedAt: null,
      rightsAcknowledged: false,
      rightsAcknowledgedAt: null,
      requiredDocsComplete: false,
      requiredDocsList: [],
      onboardingComplete: false,
      nextStepRoute: '/program-holder/sign-mou',
      nextStepLabel: 'Sign MOU',
      completedSteps: 1,
      totalSteps: 5,
      progressPercentage: 20,
    };
  }

  // Check handbook acknowledged
  const { data: handbookAck } = await supabase
    .from('program_holder_acknowledgements')
    .select('id, acknowledged_at')
    .eq('user_id', currentUserId)
    .in('document_type', ['handbook_signature_v1', 'handbook'])
    .order('acknowledged_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const handbookAcknowledged = !!handbookAck;
  const handbookAcknowledgedAt = handbookAck?.acknowledged_at || null;

  if (!handbookAcknowledged) {
    return {
      isAuthenticated: true,
      userId: currentUserId,
      isProgramHolder: true,
      isApproved: true,
      approvedAt: programHolder?.approved_at || null,
      mouSigned: true,
      mouSignedAt,
      handbookAcknowledged: false,
      handbookAcknowledgedAt: null,
      rightsAcknowledged: false,
      rightsAcknowledgedAt: null,
      requiredDocsComplete: false,
      requiredDocsList: [],
      onboardingComplete: false,
      nextStepRoute: '/program-holder/handbook',
      nextStepLabel: 'Sign Handbook',
      completedSteps: 2,
      totalSteps: 5,
      progressPercentage: 40,
    };
  }

  // Check rights acknowledged
  const { data: rightsAck } = await supabase
    .from('program_holder_acknowledgements')
    .select('id, acknowledged_at')
    .eq('user_id', currentUserId)
    .eq('document_type', 'rights')
    .maybeSingle();

  const rightsAcknowledged = !!rightsAck;
  const rightsAcknowledgedAt = rightsAck?.acknowledged_at || null;

  if (!rightsAcknowledged) {
    return {
      isAuthenticated: true,
      userId: currentUserId,
      isProgramHolder: true,
      isApproved: true,
      approvedAt: programHolder?.approved_at || null,
      mouSigned: true,
      mouSignedAt,
      handbookAcknowledged: true,
      handbookAcknowledgedAt,
      rightsAcknowledged: false,
      rightsAcknowledgedAt: null,
      requiredDocsComplete: false,
      requiredDocsList: [],
      onboardingComplete: false,
      nextStepRoute: '/program-holder/rights-responsibilities',
      nextStepLabel: 'Acknowledge Rights & Responsibilities',
      completedSteps: 3,
      totalSteps: 5,
      progressPercentage: 60,
    };
  }

  // Resolve the same canonical document checklist used by the dashboard and
  // payment-readiness views. Keeping a separate hard-coded list here caused
  // valid business_registration records and account-specific insurance
  // exemptions to be reported as missing.
  const [
    { data: documents, error: documentsError },
    { data: assignments, error: assignmentsError },
  ] = await Promise.all([
    supabase
      .from('program_holder_documents')
      .select('document_type, status, approved')
      .eq('user_id', currentUserId),
    supabase
      .from('program_holder_programs')
      .select('programs(slug)')
      .eq('program_holder_id', programHolder.id)
      .eq('status', 'active'),
  ]);

  if (documentsError || assignmentsError) {
    throw new Error('Program Holder onboarding documents could not be verified.');
  }

  const approvedTypes = new Set(
    (documents || [])
      .filter(isApprovedDocument)
      .map((document) => String(document.document_type)),
  );
  const isHvac = (assignments || []).some(
    (assignment: any) => assignment.programs?.slug === 'hvac-technician',
  );
  const features =
    programHolder.features && typeof programHolder.features === 'object'
      ? programHolder.features
      : {};
  const requiredDocuments = requiredProgramHolderDocuments(isHvac, features);
  const missingRequiredDocuments = requiredDocuments.filter(
    (requirement) => !approvedTypes.has(requirement.type),
  );
  const requiredDocsComplete = missingRequiredDocuments.length === 0;
  const requiredDocsList = missingRequiredDocuments.map(
    (requirement) => requirement.label,
  );

  if (!requiredDocsComplete) {
    return {
      isAuthenticated: true,
      userId: currentUserId,
      isProgramHolder: true,
      isApproved: true,
      approvedAt: programHolder?.approved_at || null,
      mouSigned: true,
      mouSignedAt,
      handbookAcknowledged: true,
      handbookAcknowledgedAt,
      rightsAcknowledged: true,
      rightsAcknowledgedAt,
      requiredDocsComplete: false,
      requiredDocsList,
      onboardingComplete: false,
      nextStepRoute: '/program-holder/documents?required=true',
      nextStepLabel: 'Upload Required Documents',
      completedSteps: 4,
      totalSteps: 5,
      progressPercentage: 80,
    };
  }

  // All complete!
  return {
    isAuthenticated: true,
    userId: currentUserId,
    isProgramHolder: true,
    isApproved: true,
    approvedAt: programHolder?.approved_at || null,
    mouSigned: true,
    mouSignedAt,
    handbookAcknowledged: true,
    handbookAcknowledgedAt,
    rightsAcknowledged: true,
    rightsAcknowledgedAt,
    requiredDocsComplete: true,
    requiredDocsList: [],
    onboardingComplete: true,
    nextStepRoute: null,
    nextStepLabel: null,
    completedSteps: 5,
    totalSteps: 5,
    progressPercentage: 100,
  };
}

/**
 * Check if program holder can access protected routes
 *
 * @param userId - User ID to check (optional)
 * @returns True if onboarding is complete
 */
export async function canAccessProgramHolderDashboard(userId?: string): Promise<boolean> {
  const status = await getProgramHolderOnboardingStatus(userId);
  return status.onboardingComplete;
}
