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
import {
  INVICTA_ADDENDUM_TYPE,
  INVICTA_ADDENDUM_URL,
  INVICTA_ADDENDUM_VERSION,
} from './addendum';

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

/**
 * Record the customer's acceptance of the current Invicta User Agreement
 * ADDENDUM (grades, credit ceilings, automatic upgrade, business use,
 * lost work) through the same canonical clickwrap writer, with its own
 * agreement type and version — so the addendum acceptance is recorded
 * WITH ITS VERSION alongside the agreement acceptance, in the same
 * license_agreement_acceptances store, idempotent per
 * (user, agreement, version) exactly like the agreement's.
 */
export async function recordInvictaAddendumAcceptance(
  db: SupabaseClient<any>,
  input: InvictaAgreementInput,
): Promise<RecordAgreementResult> {
  return recordAgreementAcceptance({
    supabase: db,
    userId: input.userId,
    userEmail: input.userEmail,
    userRole: input.userRole,
    agreementType: INVICTA_ADDENDUM_TYPE,
    documentVersion: INVICTA_ADDENDUM_VERSION,
    signerName: input.signerName,
    signerEmail: input.userEmail,
    signatureMethod: 'checkbox',
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
    context: input.context,
    documentUrl: INVICTA_ADDENDUM_URL,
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

/** The addendum reference, in the same shape as the agreement's. */
export function invictaAddendumReference() {
  return {
    addendumType: INVICTA_ADDENDUM_TYPE,
    addendumVersion: INVICTA_ADDENDUM_VERSION,
    addendumUrl: INVICTA_ADDENDUM_URL,
  };
}
