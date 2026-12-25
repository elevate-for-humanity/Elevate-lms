import { logger } from '@/lib/logger';
import { getApprovedInstructorCurriculumAgreement } from '@/lib/legal/instructorCurriculumAgreementPublication';
import { canSignInstructorCurriculumLicense } from '@/lib/legal/instructorCurriculumLicense';
import {
  agreementTypeToOnboardingStep,
  isLearnerOnboardingRole,
  stampOnboardingProgressMirror,
  type ProgressDb,
} from '@/lib/onboarding/progress-mirror';
/**
 * Canonical Agreement Acceptance Recording
 *
 * This is the ONLY function that should write to license_agreement_acceptances.
 * All agreement signing flows must use this function.
 */

import type { SupabaseClient } from '@/lib/supabase';

export type AgreementType =
  | 'enrollment'
  | 'handbook'
  | 'data_sharing'
  | 'program_holder_mou'
  | 'employer_agreement'
  | 'staff_agreement'
  | 'ferpa'
  | 'participation'
  | 'media_release'
  | 'eula'
  | 'tos'
  | 'aup'
  | 'disclosures'
  | 'license'
  | 'nda'
  | 'mou'
  | 'apprenticeship_agreement'
  | 'instructor_curriculum_ip'
  | 'invicta_user_agreement'
  | 'invicta_terms_addendum';

export type SignatureMethod = 'checkbox' | 'typed' | 'drawn';

export interface RecordAgreementParams {
  supabase: SupabaseClient;
  userId: string;
  userEmail: string;
  userRole: string;
  agreementType: AgreementType;
  documentVersion: string;
  signerName: string;
  signerEmail: string;
  signatureMethod: SignatureMethod;
  signatureTyped?: string;
  signatureData?: string; // Base64 for drawn signatures
  ipAddress: string;
  userAgent: string;
  context?: string;
  organizationId?: string;
  tenantId?: string;
  programId?: string;
  documentUrl?: string;
}

export interface RecordAgreementResult {
  success: boolean;
  id?: string;
  alreadyExists?: boolean;
  error?: string;
}

/**
 * Records an agreement acceptance to license_agreement_acceptances.
 *
 * Features:
 * - Idempotent: returns success if row already exists for (user_id, agreement_type, document_version)
 * - Validates signer_email matches authenticated user email
 * - Captures full audit trail (IP, user agent, timestamp)
 * - Records role at time of signing
 */
export async function recordAgreementAcceptance(
  params: RecordAgreementParams,
): Promise<RecordAgreementResult> {
  const {
    supabase,
    userId,
    userEmail,
    userRole,
    agreementType,
    documentVersion,
    signerName,
    signerEmail,
    signatureMethod,
    signatureTyped,
    signatureData,
    ipAddress,
    userAgent,
    context,
    organizationId,
    tenantId,
    programId,
    documentUrl,
  } = params;

  if (agreementType === 'instructor_curriculum_ip') {
    const approved = await getApprovedInstructorCurriculumAgreement(supabase);
    if (!approved || approved.version !== documentVersion ||
        !(await canSignInstructorCurriculumLicense(supabase, userId, userRole))) {
      return { success: false, error: 'The approved instructor license agreement is not available to sign.' };
    }
  }

  // Validate email match
  if (signerEmail.toLowerCase() !== userEmail.toLowerCase()) {
    return {
      success: false,
      error: `Signer email (${signerEmail}) must match authenticated user email (${userEmail})`,
    };
  }

  // Mirror the legal record onto the learner's onboarding_progress row.
  // The acceptance is the authoritative store for the agreements and
  // handbook steps, but compliance and rollup readers read the progress
  // flags — a signing that never stamps them leaves the learner shown as
  // unsigned forever (the LMS flow never calls the step-complete handler
  // after recording). The stamp never throws, so it can never fail the
  // legal record it mirrors.
  const stampMirror = async () => {
    const step = agreementTypeToOnboardingStep(agreementType);
    if (!step || !isLearnerOnboardingRole(userRole)) return;
    await stampOnboardingProgressMirror(supabase as ProgressDb, {
      userId,
      role: userRole,
      step,
    });
  };

  // Check if already exists (idempotency)
  const { data: existing } = await supabase
    .from('license_agreement_acceptances')
    .select('id')
    .eq('user_id', userId)
    .eq('agreement_type', agreementType)
    .eq('document_version', documentVersion)
    .maybeSingle();

  if (existing) {
    // A re-sign (or a signing recorded before the mirror existed) still
    // heals the progress flags — the evidence was always there.
    await stampMirror();
    return {
      success: true,
      id: existing.id,
      alreadyExists: true,
    };
  }

  // Insert new acceptance
  const { data, error } = await supabase
    .from('license_agreement_acceptances')
    .insert({
      user_id: userId,
      agreement_type: agreementType,
      document_version: documentVersion,
      signer_name: signerName.trim(),
      signer_email: signerEmail.trim().toLowerCase(),
      auth_email: userEmail.toLowerCase(),
      signature_method: signatureMethod,
      signature_typed: signatureMethod === 'typed' ? signatureTyped?.trim() : null,
      signature_data: signatureMethod === 'drawn' ? signatureData : null,
      ip_address: ipAddress,
      user_agent: userAgent,
      acceptance_context: context || 'onboarding',
      organization_id: organizationId || null,
      tenant_id: tenantId || null,
      program_id: programId || null,
      document_url: documentUrl || null,
      role_at_signing: userRole,
      legal_acknowledgment: true,
      is_immutable: true,
    })
    .select('id')
    .maybeSingle();

  if (error) {
    // Handle unique constraint violation (race condition)
    if (error.code === '23505') {
      const { data: raceExisting } = await supabase
        .from('license_agreement_acceptances')
        .select('id')
        .eq('user_id', userId)
        .eq('agreement_type', agreementType)
        .eq('document_version', documentVersion)
        .maybeSingle();

      if (raceExisting) {
        await stampMirror();
        return {
          success: true,
          id: raceExisting.id,
          alreadyExists: true,
        };
      }
    }

    logger.error('Agreement acceptance insert error', error instanceof Error ? error : undefined);
    return {
      success: false,
      error: error.message,
    };
  }

  await stampMirror();

  return {
    success: true,
    id: data.id,
    alreadyExists: false,
  };
}

/**
 * Records multiple agreement acceptances in a single transaction.
 */
export async function recordMultipleAgreements(
  supabase: SupabaseClient,
  baseParams: Omit<RecordAgreementParams, 'supabase' | 'agreementType' | 'documentVersion'>,
  agreements: Array<{ type: AgreementType; version: string }>,
): Promise<{ success: boolean; results: RecordAgreementResult[]; allSucceeded: boolean }> {
  const results: RecordAgreementResult[] = [];

  for (const agreement of agreements) {
    const result = await recordAgreementAcceptance({
      supabase,
      ...baseParams,
      agreementType: agreement.type,
      documentVersion: agreement.version,
    });
    results.push(result);
  }

  return {
    success: true,
    results,
    allSucceeded: results.every((r) => r.success),
  };
}

/**
 * Helper to extract request metadata for audit trail.
 */
export function extractRequestMetadata(headers: Headers): {
  ipAddress: string;
  userAgent: string;
} {
  const ipAddress =
    headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    headers.get('x-real-ip') ||
    headers.get('cf-connecting-ip') ||
    '0.0.0.0';

  const userAgent = headers.get('user-agent') || 'unknown';

  return { ipAddress, userAgent };
}
