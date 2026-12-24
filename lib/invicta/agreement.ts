import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  recordAgreementAcceptance,
  type RecordAgreementResult,
} from '@/lib/legal/recordAgreementAcceptance';
import {
  INVICTA_USER_AGREEMENT_TYPE,
  INVICTA_USER_AGREEMENT_URL,
  INVICTA_USER_AGREEMENT_VERSION,
} from './user-agreement';

export interface InvictaAgreementInput {
  userId: string;
  userEmail: string;
  userRole: string;
  signerName: string;
  ipAddress: string;
  userAgent: string;
  /** Where the acceptance happened: 'invicta_checkout' | 'cart_checkout' | 'invicta_trial'. */
  context: string;
}

/**
 * Record the customer's acceptance of the current Invicta User Agreement
 * through the canonical clickwrap writer. Callers invoke this BEFORE a
 * payment session is created, a subscription starts, or a trial starts —
 * no acceptance, no purchase — and refuse the flow when it fails.
 * Idempotent per (user, agreement, version): a repeat purchase in the
 * same version returns the existing acceptance.
 */
export async function recordInvictaAgreementAcceptance(
  db: SupabaseClient<any>,
  input: InvictaAgreementInput,
): Promise<RecordAgreementResult> {
  return recordAgreementAcceptance({
    supabase: db,
    userId: input.userId,
    userEmail: input.userEmail,
    userRole: input.userRole,
    agreementType: INVICTA_USER_AGREEMENT_TYPE,
    documentVersion: INVICTA_USER_AGREEMENT_VERSION,
    signerName: input.signerName,
    signerEmail: input.userEmail,
    signatureMethod: 'checkbox',
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
    context: input.context,
    documentUrl: INVICTA_USER_AGREEMENT_URL,
  });
}

/** The reference every purchase surface shows and every checkout returns. */
export function invictaAgreementReference() {
  return {
    agreementType: INVICTA_USER_AGREEMENT_TYPE,
    agreementVersion: INVICTA_USER_AGREEMENT_VERSION,
    agreementUrl: INVICTA_USER_AGREEMENT_URL,
  };
}
