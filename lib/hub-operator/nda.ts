import 'server-only';

import {
  OPERATOR_NDA_KEY,
  OPERATOR_NDA_NAME,
  OPERATOR_NDA_VERSION,
  OPERATOR_NDA_TEXT,
  operatorNdaSha256,
} from '@/lib/hub-operator/nda-text';
import type { HubOperatorDatabase } from '@/lib/hub-operator/grants';

export interface NdaSignature {
  id: string;
  signerName: string;
  signedAt: string;
  agreementVersion: string;
}

/** The current-version NDA signature on file for an operator, if any. */
export async function loadNdaSignature(
  db: HubOperatorDatabase,
  userId: string,
): Promise<NdaSignature | null> {
  const { data, error } = await db
    .from('operator_nda_signatures')
    .select('id, signer_name, signed_at, agreement_version')
    .eq('user_id', userId)
    .eq('agreement_key', OPERATOR_NDA_KEY)
    .eq('agreement_version', OPERATOR_NDA_VERSION)
    .order('signed_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error('NDA status is unavailable.');
  if (!data) return null;
  return {
    id: data.id,
    signerName: data.signer_name,
    signedAt: data.signed_at,
    agreementVersion: data.agreement_version,
  };
}

export async function hasSignedOperatorNda(
  db: HubOperatorDatabase,
  userId: string,
): Promise<boolean> {
  return (await loadNdaSignature(db, userId)) !== null;
}

export interface RecordNdaSignatureInput {
  userId: string;
  signerName: string;
  signatureData: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

/**
 * Record an operator's NDA signature. The signed copy is filed on the
 * operator's record (operator_nda_signatures) where Elizabeth can see it in
 * her admin; the agreements row carries the same text for the platform's
 * document machinery.
 */
export async function recordNdaSignature(
  db: HubOperatorDatabase,
  input: RecordNdaSignatureInput,
): Promise<NdaSignature> {
  await ensureOperatorNdaAgreementRow(db);
  const { data, error } = await db
    .from('operator_nda_signatures')
    .insert({
      user_id: input.userId,
      agreement_key: OPERATOR_NDA_KEY,
      agreement_version: OPERATOR_NDA_VERSION,
      content_sha256: operatorNdaSha256(),
      signer_name: input.signerName,
      signature_data: input.signatureData,
      ip_address: input.ipAddress ?? null,
      user_agent: input.userAgent ?? null,
    })
    .select('id, signer_name, signed_at, agreement_version')
    .single();
  if (error || !data) throw new Error('The signature could not be recorded.');
  return {
    id: data.id,
    signerName: data.signer_name,
    signedAt: data.signed_at,
    agreementVersion: data.agreement_version,
  };
}

/**
 * Keep the platform `agreements` row in step with the code-carried NDA
 * text (single source of truth in nda-text.ts). Idempotent upsert by
 * (name, version).
 */
export async function ensureOperatorNdaAgreementRow(db: HubOperatorDatabase): Promise<void> {
  const { data: existing, error } = await db
    .from('agreements')
    .select('id')
    .eq('name', OPERATOR_NDA_NAME)
    .eq('version', OPERATOR_NDA_VERSION)
    .maybeSingle();
  if (error) return; // The signature table is the gate's record; never block signing on this mirror.
  if (existing) return;
  await db.from('agreements').insert({
    name: OPERATOR_NDA_NAME,
    version: OPERATOR_NDA_VERSION,
    content: OPERATOR_NDA_TEXT,
    required_for: 'hub_operator',
    is_active: true,
  });
}
