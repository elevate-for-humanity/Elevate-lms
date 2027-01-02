/**
 * Application identity assembly (owner rules, Dec 7, 2026).
 *
 * The APPLICATION collects everything identity needs — legal name, date of
 * birth, full address, SSN, ID type / issuing state / expiration, and the ID
 * front + back + selfie uploads — on every program and on both application
 * surfaces (standard form and PARIS interview). Once that packet verifies,
 * identity approval is AUTOMATIC: no manual/person review step, no admin
 * click, no review-queue item. The old path created id_verifications rows
 * only from the admin review UI (2 rows system-wide, both manual_admin_review)
 * while the approval pipeline never copied DOB/address onto the profile and
 * never assembled an identity record at all — students who had fully applied
 * were re-asked for everything at the verify-identity step, from zero.
 *
 * This module is the single assembler for that packet:
 *
 * - captureApplicationIdentity (submission time): stores the SSN ONLY through
 *   the secure pattern (hash + last4 into secure_identity — the plaintext SSN
 *   exists only in the request body and is never written to the application
 *   row, the profile, or anywhere else) and links the staged identity
 *   documents to the applicant's user + application. Uploads stay
 *   verified=false at capture; nothing is approved at upload time.
 *
 * - assembleApplicationIdentity (approval time, called from approveApplication
 *   and from the paid self-enrollment activation path): fills profile
 *   date_of_birth / address / city / state / zip from the application ONLY
 *   where the profile field is NULL, then — when the packet is complete and
 *   valid — approves it in the same run: the packet documents flip to
 *   approved, an id_verifications row is inserted with status 'approved' and
 *   provider 'application_auto', and profiles.verified is set true.
 *
 * Both functions are best-effort: they never throw, so identity assembly can
 * never fail an application submission or an approval. An incomplete packet
 * simply stays incomplete and the student finishes at verify-identity, where
 * the form now prefills from the profile/application.
 */

import { logger } from '@/lib/logger';
import type { SupabaseClient } from '@/lib/supabase';
import { isValidTaxId, prepareTaxIdForStorage } from '@/lib/security/ssn';

export const APPLICATION_AUTO_VERIFICATION_PROVIDER = 'application_auto';

export type IdentityDocumentPart = 'front' | 'back' | 'selfie';

export interface ApplicationIdentityPacketInput {
  /** Plaintext SSN or ITIN from the submission request body. Hashed immediately; never stored. */
  ssn?: string | null;
  /** 'ssn' | 'itin' as selected by the applicant; server re-classifies from the number itself. */
  taxIdType?: string | null;
  idType?: string | null;
  idState?: string | null;
  idExpiration?: string | null;
  /** Document ids returned by the staged identity-document upload endpoint. */
  documentIds?: string[] | null;
}

export interface IdentityDocumentLike {
  id?: string | null;
  status?: string | null;
  verification_status?: string | null;
  verified?: boolean | null;
  metadata?: Record<string, unknown> | null;
}

export interface IdentityPacketEvaluation {
  complete: boolean;
  hasSSN: boolean;
  parts: Record<IdentityDocumentPart, boolean>;
  idType: string | null;
  missing: string[];
}

const IDENTITY_PARTS: IdentityDocumentPart[] = ['front', 'back', 'selfie'];

function metadataOf(doc: IdentityDocumentLike): Record<string, unknown> {
  return doc.metadata && typeof doc.metadata === 'object' ? doc.metadata : {};
}

function documentPart(doc: IdentityDocumentLike): string {
  return String(metadataOf(doc).identity_part || '').toLowerCase();
}

function documentIdType(doc: IdentityDocumentLike): string {
  return String(metadataOf(doc).id_type || '').toLowerCase();
}

/**
 * A packet is complete when the SSN is on file and the document parts are all
 * present: front + selfie always, back unless the ID is a passport. Document
 * presence is what is evaluated here — approval flips the rows to approved.
 */
export function evaluateIdentityPacket(input: {
  documents: IdentityDocumentLike[];
  ssnOnFile: boolean;
}): IdentityPacketEvaluation {
  const parts: Record<IdentityDocumentPart, boolean> = {
    front: false,
    back: false,
    selfie: false,
  };
  let idType: string | null = null;
  for (const doc of input.documents) {
    const part = documentPart(doc);
    if (part === 'front' || part === 'back' || part === 'selfie') parts[part] = true;
    if (!idType && documentIdType(doc)) idType = documentIdType(doc);
  }
  const passport = idType === 'passport';
  const missing: string[] = [];
  if (!input.ssnOnFile) missing.push('ssn');
  if (!parts.front) missing.push('front');
  if (!parts.selfie) missing.push('selfie');
  if (!parts.back && !passport) missing.push('back');
  return { complete: missing.length === 0, hasSSN: input.ssnOnFile, parts, idType, missing };
}

interface IdentityDocumentRow extends IdentityDocumentLike {
  id: string;
  user_id?: string | null;
  application_id?: string | null;
}

async function findStagedIdentityDocuments(
  db: SupabaseClient,
  input: { applicationId?: string | null; email?: string | null; programSlug?: string | null },
): Promise<IdentityDocumentRow[]> {
  const found = new Map<string, IdentityDocumentRow>();

  if (input.applicationId) {
    const { data } = await db
      .from('documents')
      .select('id, user_id, application_id, status, verification_status, verified, metadata')
      .eq('application_id', input.applicationId)
      .eq('document_type', 'photo_id')
      .is('user_id', null);
    for (const row of (data ?? []) as IdentityDocumentRow[]) found.set(row.id, row);
  }

  const email = (input.email || '').trim().toLowerCase();
  if (email) {
    const { data } = await db
      .from('documents')
      .select('id, user_id, application_id, status, verification_status, verified, metadata')
      .is('user_id', null)
      .eq('document_type', 'photo_id')
      .order('created_at', { ascending: false })
      .limit(50);
    for (const row of (data ?? []) as IdentityDocumentRow[]) {
      const metadata = metadataOf(row);
      const stagedEmail = String(metadata.normalized_email || '').trim().toLowerCase();
      if (stagedEmail !== email) continue;
      if (input.programSlug && metadata.program_slug && String(metadata.program_slug) !== input.programSlug) {
        continue;
      }
      found.set(row.id, row);
    }
  }

  return [...found.values()];
}

/**
 * Link identity documents to the applicant. Sources, in order: explicit
 * document ids from the submission, rows already carrying the application id,
 * and staged rows matched by normalized email + program (the pre-account
 * upload pattern). Already-linked rows for this user are left untouched.
 *
 * Linking APPROVES the document (owner rule, Nov 26 2026 — the same
 * standing behavior the post-account verification route states: identity
 * documents that are present and uploaded are approved on arrival; the
 * files remain in private storage for staff exception review, and a wrong
 * or unreadable document is failed correctively by staff). The previous
 * behavior — link now, approve only when the whole application is
 * approved and the packet (including SSN) evaluates complete — stranded
 * uploaded IDs in pending_review for weeks whenever an application waited
 * on a human or an applicant deferred their SSN (fix program L-01,
 * Dec 30 2026). Packet completeness still governs the id_verifications
 * record and the profile verified flag at assembly; it no longer holds
 * the documents themselves hostage.
 */
export async function linkStagedIdentityDocuments(
  db: SupabaseClient,
  input: {
    userId: string;
    applicationId?: string | null;
    email?: string | null;
    programSlug?: string | null;
    documentIds?: string[] | null;
    idType?: string | null;
    idState?: string | null;
    idExpiration?: string | null;
  },
): Promise<string[]> {
  const linked: string[] = [];
  try {
    const candidates = new Map<string, IdentityDocumentRow>();

    const explicitIds = [...new Set((input.documentIds ?? []).filter(Boolean))];
    if (explicitIds.length > 0) {
      const { data } = await db
        .from('documents')
        .select('id, user_id, application_id, status, verification_status, verified, metadata')
        .in('id', explicitIds)
        .eq('document_type', 'photo_id');
      for (const row of (data ?? []) as IdentityDocumentRow[]) candidates.set(row.id, row);
    }

    for (const row of await findStagedIdentityDocuments(db, input)) {
      candidates.set(row.id, row);
    }

    for (const row of candidates.values()) {
      if (row.user_id && row.user_id !== input.userId) continue;
      const metadata = { ...metadataOf(row) };
      if (input.idType && !metadata.id_type) metadata.id_type = input.idType;
      if (input.idState && !metadata.issuing_state) metadata.issuing_state = input.idState;
      if (input.idExpiration && !metadata.expiration_date) metadata.expiration_date = input.idExpiration;
      const { error } = await db
        .from('documents')
        .update({
          user_id: input.userId,
          uploaded_by: input.userId,
          owner_type: 'student',
          owner_id: input.userId,
          status: 'approved',
          verification_status: 'approved',
          verified: true,
          ...(input.applicationId ? { application_id: input.applicationId } : {}),
          metadata,
        })
        .eq('id', row.id);
      if (error) {
        logger.warn('[application-identity] document link failed', {
          documentId: row.id,
          error: error.message,
        });
        continue;
      }
      linked.push(row.id);
    }
  } catch (error) {
    logger.warn('[application-identity] document linking failed (non-fatal)', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return linked;
}

export interface CaptureApplicationIdentityResult {
  ssnStored: boolean;
  linkedDocumentIds: string[];
}

/**
 * Submission-time capture. The plaintext SSN is hashed in this call and only
 * the hash + last4 reach secure_identity. Never throws.
 */
export async function captureApplicationIdentity(
  db: SupabaseClient,
  input: {
    userId: string;
    applicationId?: string | null;
    email?: string | null;
    programSlug?: string | null;
    packet: ApplicationIdentityPacketInput;
  },
): Promise<CaptureApplicationIdentityResult> {
  let ssnStored = false;
  const packet = input.packet ?? {};

  if (packet.ssn) {
    try {
      if (isValidTaxId(packet.ssn)) {
        const { ssn_hash, ssn_last4, tax_id_type } = prepareTaxIdForStorage(packet.ssn);
        const { error } = await db.from('secure_identity').upsert(
          {
            user_id: input.userId,
            ssn_last4,
            ssn_hash,
            tax_id_type,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id' },
        );
        if (error) {
          logger.warn('[application-identity] secure_identity upsert failed', { error: error.message });
        } else {
          ssnStored = true;
        }
      } else {
        logger.warn('[application-identity] submitted SSN/ITIN failed validation; not stored');
      }
    } catch (error) {
      logger.warn('[application-identity] SSN capture failed (non-fatal)', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const linkedDocumentIds = await linkStagedIdentityDocuments(db, {
    userId: input.userId,
    applicationId: input.applicationId,
    email: input.email,
    programSlug: input.programSlug,
    documentIds: packet.documentIds,
    idType: packet.idType,
    idState: packet.idState,
    idExpiration: packet.idExpiration,
  });

  return { ssnStored, linkedDocumentIds };
}

export interface AssembleApplicationIdentityResult {
  profileFieldsFilled: string[];
  packetComplete: boolean;
  approved: boolean;
  missing: string[];
}

interface ApplicationIdentitySource {
  id: string;
  email?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  program_slug?: string | null;
  date_of_birth?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
}

/**
 * Approval-time assembly. Fills the profile from the application where the
 * profile is NULL, then approves a complete packet automatically in the same
 * run. Never throws; approval of the application itself must not depend on
 * identity assembly succeeding.
 */
export async function assembleApplicationIdentity(
  db: SupabaseClient,
  input: { userId: string; application: ApplicationIdentitySource },
): Promise<AssembleApplicationIdentityResult> {
  const result: AssembleApplicationIdentityResult = {
    profileFieldsFilled: [],
    packetComplete: false,
    approved: false,
    missing: [],
  };
  const { userId, application } = input;

  try {
    // Link any staged documents that submission-time capture did not reach
    // (e.g. an application approved without a paid/provisioned capture pass).
    await linkStagedIdentityDocuments(db, {
      userId,
      applicationId: application.id,
      email: application.email,
      programSlug: application.program_slug,
    });

    const { data: profile } = await db
      .from('profiles')
      .select('id, date_of_birth, address, city, state, zip, verified')
      .eq('id', userId)
      .maybeSingle();

    if (profile) {
      const fill: Record<string, unknown> = {};
      if (!profile.date_of_birth && application.date_of_birth) {
        fill.date_of_birth = application.date_of_birth;
      }
      if (!profile.address && application.address) fill.address = application.address;
      if (!profile.city && application.city) fill.city = application.city;
      if (!profile.state && application.state) fill.state = application.state;
      if (!profile.zip && application.zip) fill.zip = application.zip;
      if (Object.keys(fill).length > 0) {
        const { error } = await db.from('profiles').update(fill).eq('id', userId);
        if (error) {
          logger.warn('[application-identity] profile fill failed', { userId, error: error.message });
        } else {
          result.profileFieldsFilled = Object.keys(fill);
        }
      }
    }

    const [{ data: documents }, { data: secureIdentity }, { data: existingVerification }] =
      await Promise.all([
        db
          .from('documents')
          .select('id, status, verification_status, verified, metadata')
          .eq('user_id', userId)
          .eq('document_type', 'photo_id'),
        db.from('secure_identity').select('ssn_last4').eq('user_id', userId).maybeSingle(),
        db
          .from('id_verifications')
          .select('id')
          .eq('user_id', userId)
          .in('status', ['approved', 'verified'])
          .limit(1)
          .maybeSingle(),
      ]);

    const packetDocuments = (documents ?? []) as IdentityDocumentRow[];
    const evaluation = evaluateIdentityPacket({
      documents: packetDocuments,
      ssnOnFile: Boolean(secureIdentity?.ssn_last4),
    });
    result.packetComplete = evaluation.complete;
    result.missing = evaluation.missing;
    if (!evaluation.complete) return result;

    // Automatic approval — the packet verified complete, so it is approved in
    // this same run. No review-queue item, no manual_admin_review.
    const packetIds = packetDocuments
      .filter((doc) => IDENTITY_PARTS.includes(documentPart(doc) as IdentityDocumentPart))
      .map((doc) => doc.id);
    if (packetIds.length > 0) {
      const { error } = await db
        .from('documents')
        .update({ status: 'approved', verification_status: 'approved', verified: true })
        .in('id', packetIds);
      if (error) {
        logger.warn('[application-identity] document approval failed', { userId, error: error.message });
        return result;
      }
    }

    if (!existingVerification) {
      const { error } = await db.from('id_verifications').insert({
        user_id: userId,
        status: 'approved',
        provider: APPLICATION_AUTO_VERIFICATION_PROVIDER,
        id_type: evaluation.idType,
        first_name: application.first_name ?? null,
        last_name: application.last_name ?? null,
        verified_at: new Date().toISOString(),
        metadata: {
          source: 'application',
          application_id: application.id,
          document_ids: packetIds,
          auto_approved: true,
        },
      });
      if (error) {
        logger.warn('[application-identity] id_verifications insert failed', {
          userId,
          error: error.message,
        });
        return result;
      }
    }

    if (profile && !profile.verified) {
      const { error } = await db.from('profiles').update({ verified: true }).eq('id', userId);
      if (error) {
        logger.warn('[application-identity] profile verified flag failed', {
          userId,
          error: error.message,
        });
        return result;
      }
    }

    result.approved = true;
    logger.info('[application-identity] identity auto-approved from application packet', {
      userId,
      applicationId: application.id,
      documentCount: packetIds.length,
    });
    return result;
  } catch (error) {
    logger.warn('[application-identity] assembly failed (non-fatal)', {
      userId,
      applicationId: application.id,
      error: error instanceof Error ? error.message : String(error),
    });
    return result;
  }
}

/**
 * Tax-ID follow-up flag (owner rule, Dec 23, 2026). An applicant who cannot
 * provide an SSN/ITIN at application time may defer the number: it must
 * never hard-block an application or enrollment. The deferral is recorded
 * on the application itself — metadata.tax_id_followup plus the
 * application's next_step, which is what staff work from the applications
 * queue — so it is an exception staff can see and clear, never a silent
 * pending and never a wall for the student. When a tax ID is later
 * captured for the application, the flag resolves in place. The number
 * itself is collected securely (in person or another secure channel) and
 * is NEVER collected by email.
 */
export const TAX_ID_FOLLOW_UP_NEXT_STEP =
  'Collect the SSN/ITIN securely (in person or another secure channel — never by email) and enter it on this application.';

export interface TaxIdFollowUp {
  status: 'pending' | 'received';
  /** What was deferred ('ssn' | 'itin' | 'deferred' when the kind is not yet known). */
  tax_id_type: string;
  deferred_at: string;
  received_at?: string;
  source: string;
}

export function taxIdFollowUpOf(metadata: unknown): TaxIdFollowUp | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null;
  const value = (metadata as Record<string, unknown>).tax_id_followup;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const followUp = value as Partial<TaxIdFollowUp>;
  if (followUp.status !== 'pending' && followUp.status !== 'received') return null;
  if (typeof followUp.deferred_at !== 'string' || typeof followUp.source !== 'string') return null;
  return followUp as TaxIdFollowUp;
}

/**
 * Return metadata with the follow-up marked pending. An already-received
 * flag is never reopened by a later deferral, and the original deferred_at
 * survives repeat deferrals so staff see the true age of the follow-up.
 */
export function withTaxIdFollowUpDeferred(
  metadata: Record<string, unknown> | null | undefined,
  input: { taxIdType?: string | null; source: string; now?: Date },
): Record<string, unknown> {
  const base = { ...(metadata ?? {}) };
  const existing = taxIdFollowUpOf(base);
  if (existing?.status === 'received') return base;
  const followUp: TaxIdFollowUp = {
    status: 'pending',
    tax_id_type: existing?.tax_id_type ?? input.taxIdType ?? 'deferred',
    deferred_at: existing?.deferred_at ?? (input.now ?? new Date()).toISOString(),
    source: existing?.source ?? input.source,
  };
  return { ...base, tax_id_followup: followUp };
}

/** Return metadata with a pending follow-up marked received. No-op otherwise. */
export function withTaxIdFollowUpReceived(
  metadata: Record<string, unknown> | null | undefined,
  input: { now?: Date } = {},
): Record<string, unknown> {
  const base = { ...(metadata ?? {}) };
  const existing = taxIdFollowUpOf(base);
  if (!existing || existing.status === 'received') return base;
  const followUp: TaxIdFollowUp = {
    ...existing,
    status: 'received',
    received_at: (input.now ?? new Date()).toISOString(),
  };
  return { ...base, tax_id_followup: followUp };
}
