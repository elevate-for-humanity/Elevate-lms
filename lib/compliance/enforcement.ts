import { logger } from '@/lib/logger';
/**
 * Compliance Enforcement Module
 * Handles onboarding progress tracking and compliance enforcement
 */

import { createClient } from '@/lib/supabase/client';

export async function updateOnboardingProgress(
  userId: string,
  step: string,
  value: boolean,
): Promise<void> {
  const supabase = createClient();

  if (!supabase) {
    logger.warn('[Compliance] Supabase not configured, skipping progress update');
    return;
  }

  // Map step names to onboarding_progress column names
  const columnMap: Record<string, string> = {
    profile: 'profile_completed',
    agreements: 'agreements_completed',
    handbook: 'handbook_acknowledged',
    documents: 'documents_uploaded',
    orientation: 'orientation_completed',
  };

  const column = columnMap[step];
  if (!column) {
    logger.warn(`[Compliance] Unknown onboarding step: ${step}`);
    return;
  }

  try {
    await supabase.from('onboarding_progress').upsert(
      {
        user_id: userId,
        [column]: value,
        updated_at: new Date().toISOString(),
      },
      {
        onConflict: 'user_id',
      },
    );
  } catch (error) {
    logger.error('[Compliance] Failed to update onboarding progress:', error);
  }
}

export async function getOnboardingProgress(userId: string): Promise<Record<string, string>> {
  const supabase = createClient();

  if (!supabase) {
    return {};
  }

  try {
    // One flag row per learner. This previously reduced (step, status)
    // rows into a per-step map — but the row's single `step` column only
    // ever names the last step touched and its `status` is the overall
    // rollup, so no step could ever read 'completed' from it.
    const { data } = await supabase
      .from('onboarding_progress')
      .select('profile_completed, agreements_completed, handbook_acknowledged, documents_uploaded, orientation_completed')
      .eq('user_id', userId)
      .maybeSingle();

    if (!data) return {};

    const flag = (value: boolean | null | undefined) => (value ? 'completed' : 'pending');
    return {
      profile: flag(data.profile_completed),
      agreements: flag(data.agreements_completed),
      handbook: flag(data.handbook_acknowledged),
      documents: flag(data.documents_uploaded),
      orientation: flag(data.orientation_completed),
    };
  } catch (error) {
    logger.error('[Compliance] Failed to get onboarding progress:', error);
    return {};
  }
}

export async function checkComplianceStatus(
  userId: string,
  context?: string,
): Promise<ComplianceStatus> {
  const progress = await getOnboardingProgress(userId);

  const requiredSteps = ['profile', 'documents', 'agreements', 'verification'];

  const missingSteps = requiredSteps.filter((step) => progress[step] !== 'completed');

  return {
    isCompliant: missingSteps.length === 0,
    missingSteps,
    canAccess: missingSteps.length === 0,
    onboardingComplete: !missingSteps.includes('profile') && !missingSteps.includes('verification'),
    agreementsComplete: !missingSteps.includes('agreements'),
    handbookComplete: true, // checked separately via API
    missingAgreements: missingSteps.includes('agreements')
      ? ['enrollment', 'participation', 'ferpa']
      : [],
    redirectTo: missingSteps.length > 0 ? '/onboarding/learner' : null,
  };
}

export type ComplianceStatus = {
  isCompliant: boolean;
  missingSteps: string[];
  canAccess: boolean;
  onboardingComplete: boolean;
  agreementsComplete: boolean;
  handbookComplete: boolean;
  missingAgreements: string[];
  redirectTo: string | null;
};

export interface AgreementAcceptanceParams {
  userId: string;
  agreementType: string;
  documentVersion: string;
  signerName: string;
  signerEmail: string;
  authEmail?: string;
  signatureMethod: 'checkbox' | 'typed' | 'drawn';
  signatureData?: string;
  signatureTyped?: string;
  acceptanceContext?: string;
  programId?: string;
  tenantId?: string;
  organizationId?: string;
}

export async function recordAgreementAcceptance(
  params: AgreementAcceptanceParams,
): Promise<{ success: boolean; acceptanceId?: string; error?: string }> {
  try {
    const res = await fetch('/api/compliance/record', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'agreement_acceptance',
        agreementType: params.agreementType,
        documentVersion: params.documentVersion,
        signerName: params.signerName,
        signerEmail: params.signerEmail,
        authEmail: params.authEmail,
        signatureMethod: params.signatureMethod,
        signatureData: params.signatureData,
        signatureTyped: params.signatureTyped,
        acceptanceContext: params.acceptanceContext,
        programId: params.programId,
        tenantId: params.tenantId,
        organizationId: params.organizationId,
      }),
    });
    const result = await res.json().catch(() => null);
    if (!res.ok || !result?.success) {
      // Surface the server's specific reason (validation, email mismatch,
      // database error). Swallowing it into a generic message made every
      // recording failure undiagnosable — including a missing API route,
      // which presented to every student as "Failed to record agreement".
      const serverError =
        (result && typeof result.error === 'string' && result.error) ||
        `Agreement recording failed (HTTP ${res.status})`;
      logger.error('[Compliance] Failed to record agreement acceptance:', serverError);
      return { success: false, error: serverError };
    }
    return { success: true, acceptanceId: result.acceptanceId };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error('[Compliance] Failed to record agreement acceptance:', error);
    return { success: false, error: `Failed to record agreement: ${message}` };
  }
}

export async function getCurrentAgreementVersions(): Promise<Record<string, string>> {
  const client = createClient();
  const { data } = await client
    .from('agreement_versions')
    .select('agreement_type, version')
    .eq('is_current', true);
  const versions: Record<string, string> = {};
  (data || []).forEach((row: any) => {
    versions[row.agreement_type] = row.version;
  });
  return versions;
}

export async function recordHandbookAcknowledgment({
  userId,
  handbookVersion,
}: {
  userId: string;
  handbookVersion: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const res = await fetch('/api/compliance/record', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'handbook_acknowledgment', handbookVersion }),
    });
    const result = await res.json().catch(() => null);
    if (!res.ok || !result?.success) {
      const serverError =
        (result && typeof result.error === 'string' && result.error) ||
        `Handbook acknowledgment failed (HTTP ${res.status})`;
      logger.error('[Compliance] Failed to record handbook acknowledgment:', serverError);
      return { success: false, error: serverError };
    }
    return { success: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error('[Compliance] Failed to record handbook acknowledgment:', error);
    return { success: false, error: `Failed to record acknowledgment: ${message}` };
  }
}
