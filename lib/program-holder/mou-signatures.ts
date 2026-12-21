import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ACHIEVE_HOLDER_ID,
  achieveCnaAgreements,
  hasCurrentAchieveSignature,
} from './achieve-cna-agreements';

type Holder = {
  id: string;
  user_id: string | null;
  organization_name?: string | null;
  features?: Record<string, any> | null;
  mou_holder_signed_at?: string | null;
  mou_holder_name?: string | null;
};

export function holderHasSignedMou(
  holder: Pick<Holder, 'id' | 'features' | 'mou_holder_signed_at'>,
) {
  if (!holder.mou_holder_signed_at) return false;
  if (holder.id !== ACHIEVE_HOLDER_ID) return true;
  return hasCurrentAchieveSignature(
    holder.features,
    'mou',
    achieveCnaAgreements(holder.features)?.digest,
  );
}

export function holderMouCountersigned(holder: {
  id: string;
  features?: Record<string, any> | null;
  mou_holder_signed_at?: string | null;
  mou_status?: string | null;
  mou_admin_signed_at?: string | null;
}) {
  if (holder.id === ACHIEVE_HOLDER_ID) {
    if (!holderHasSignedMou(holder)) return false;
    const receipt = holder.features?.achieve_cna_signed_mou;
    const adminReceipt = holder.features?.program_holder_mou_countersignatures?.[receipt.version];
    return Boolean(
      adminReceipt?.acceptance_id === receipt.acceptance_id && adminReceipt?.signed_at,
    );
  }
  if (
    holder.mou_admin_signed_at &&
    holder.mou_holder_signed_at &&
    Date.parse(holder.mou_admin_signed_at) < Date.parse(holder.mou_holder_signed_at)
  )
    return false;
  return Boolean(
    holder.mou_admin_signed_at ||
    ['fully_executed', 'countersigned'].includes(holder.mou_status ?? ''),
  );
}

export function holderMouReviewIdentity(
  holder: Pick<Holder, 'id' | 'features' | 'mou_holder_signed_at'>,
) {
  if (!holderHasSignedMou(holder)) return null;
  const receipt =
    holder.features?.[
      holder.id === ACHIEVE_HOLDER_ID ? 'achieve_cna_signed_mou' : 'program_holder_mou_receipt'
    ];
  return JSON.stringify([
    holder.id,
    holder.mou_holder_signed_at,
    receipt?.version ?? null,
    receipt?.acceptance_id ?? null,
  ]);
}

export const holderCountersignFields =
  'id,features,mou_status,mou_holder_signed_at,mou_admin_signed_at,mou_admin_name,mou_admin_sig_url,updated_at';

type HolderCountersignSnapshot = {
  id: string;
  mou_holder_signed_at: string | null;
  mou_status: string | null;
  mou_admin_signed_at: string | null;
  mou_admin_sig_url?: string | null;
  mou_admin_name?: string | null;
  updated_at: string | null;
  features?: Record<string, any> | null;
};

async function attemptHolderCountersignature(
  db: SupabaseClient,
  holder: HolderCountersignSnapshot,
  signing: { name?: string; path?: string },
) {
  const now = new Date().toISOString();
  const features = holder.features ?? {};
  const receipt =
    holder.id === ACHIEVE_HOLDER_ID
      ? features.achieve_cna_signed_mou
      : features.program_holder_mou_receipt;
  const history = features.program_holder_mou_countersignatures ?? {};
  const adminEvidence = {
    signed_at: now,
    name: signing.name ?? null,
    signature_path: signing.path ?? null,
    acceptance_id: receipt?.acceptance_id ?? null,
  };
  let update = db
    .from('program_holders')
    .update({
      mou_signed: true,
      mou_status: 'fully_executed',
      mou_admin_signed_at: now,
      updated_at: now,
      mou_admin_name: adminEvidence.name,
      mou_admin_sig_url: adminEvidence.signature_path,
      features: {
        ...features,
        ...(holder.mou_admin_signed_at &&
        !Object.values(history).some(
          (entry: any) =>
            typeof entry?.signed_at === 'string' &&
            Date.parse(entry.signed_at) === Date.parse(holder.mou_admin_signed_at!),
        )
          ? {
              historical_mou_countersignature: {
                signed_at: holder.mou_admin_signed_at,
                name: holder.mou_admin_name ?? null,
                signature_path: holder.mou_admin_sig_url ?? null,
              },
            }
          : {}),
        program_holder_mou_countersignatures: {
          ...history,
          [receipt?.version ?? 'unversioned']: adminEvidence,
        },
      },
    })
    .eq('id', holder.id)
    .eq('mou_holder_signed_at', holder.mou_holder_signed_at);
  update =
    holder.mou_admin_signed_at === null
      ? update.is('mou_admin_signed_at', null)
      : update.eq('mou_admin_signed_at', holder.mou_admin_signed_at);
  update =
    holder.mou_status === null
      ? update.is('mou_status', null)
      : update.eq('mou_status', holder.mou_status);
  update =
    holder.updated_at === null
      ? update.is('updated_at', null)
      : update.eq('updated_at', holder.updated_at);
  return update
    .select(
      'id,name,payout_share,mou_status,mou_holder_name,mou_holder_signed_at,mou_holder_sig_url,mou_admin_name,mou_admin_signed_at,mou_admin_sig_url,mou_final_pdf_url',
    )
    .maybeSingle();
}

export async function saveHolderCountersignature(
  db: SupabaseClient,
  holder: HolderCountersignSnapshot,
  signing: { name?: string; path?: string } = {},
) {
  if (
    holderMouCountersigned(holder) ||
    !holder.mou_holder_signed_at ||
    !holderHasSignedMou(holder)
  ) {
    return { data: null, error: null };
  }
  const first = await attemptHolderCountersignature(db, holder, signing);
  if (first.error || first.data) return first;
  // The guarded update matched 0 rows: a concurrent write moved one of
  // the guard fields (mou_admin_signed_at / mou_status / updated_at)
  // after the caller read the holder. Re-read the holder row and retry
  // once against the fresh snapshot, rebuilding the features payload
  // from it so the concurrent write is not clobbered. If the fresh row
  // is already countersigned or no longer holder-signed, the first
  // (empty) result stands — there is nothing left to save.
  const { data: fresh, error: freshError } = await db
    .from('program_holders')
    .select(holderCountersignFields)
    .eq('id', holder.id)
    .maybeSingle();
  if (
    freshError ||
    !fresh ||
    holderMouCountersigned(fresh) ||
    !fresh.mou_holder_signed_at ||
    !holderHasSignedMou(fresh)
  ) {
    return first;
  }
  return attemptHolderCountersignature(db, fresh, signing);
}

function protectedReceipt(holder: Holder) {
  if (!holderHasSignedMou(holder)) return null;
  const receipt =
    holder.features?.[
      holder.id === ACHIEVE_HOLDER_ID ? 'achieve_cna_signed_mou' : 'program_holder_mou_receipt'
    ];
  if (
    !receipt ||
    typeof receipt.acceptance_id !== 'string' ||
    typeof receipt.signed_at !== 'string' ||
    !holderAgreementVersion(holder.id, receipt.version)
  )
    return null;
  return receipt;
}
const fields =
  'id,user_id,signer_name,signer_title,signed_at,countersigned_at,organization_name,program_holder_id,mou_version,compensation_model,compensation_rate,supervisor_name,supervisor_license';

export function holderAgreementVersion(holderId: string, version: string | null): boolean {
  return (
    version === `3.0-${holderId}` ||
    (holderId === ACHIEVE_HOLDER_ID &&
      /^achieve-cna-mou-[0-9a-f]{64}-[0-9a-f-]{36}$/i.test(version || ''))
  );
}

export async function loadHolderMouSignatures(db: SupabaseClient, holders: Holder[]) {
  const ids = holders.map((holder) => holder.id);
  const users = [
    ...new Set(holders.map((holder) => holder.user_id).filter((id): id is string => Boolean(id))),
  ];
  const receiptIds = holders.flatMap((holder) => protectedReceipt(holder)?.acceptance_id ?? []);
  const [linked, legacy, accepted] = await Promise.all([
    ids.length
      ? db
          .from('mou_signatures')
          .select(fields)
          .in('program_holder_id', ids)
          .not('signed_at', 'is', null)
      : { data: [], error: null },
    users.length
      ? db
          .from('mou_signatures')
          .select(fields)
          .is('program_holder_id', null)
          .in('user_id', users)
          .not('signed_at', 'is', null)
      : { data: [], error: null },
    receiptIds.length
      ? db
          .from('license_agreement_acceptances')
          .select('id,user_id,document_version')
          .eq('agreement_type', 'program_holder_mou')
          .in('id', receiptIds)
      : { data: [], error: null },
  ]);
  const signatures = [...(linked.data || [])];
  for (const holder of holders) {
    if (!holder.user_id) continue;
    for (const row of legacy.data || []) {
      if (row.user_id === holder.user_id && holderAgreementVersion(holder.id, row.mou_version))
        signatures.push({ ...row, program_holder_id: holder.id });
    }
    const receipt = protectedReceipt(holder);
    const evidence =
      receipt &&
      (accepted.data ?? []).find(
        (row) =>
          row.id === receipt.acceptance_id &&
          row.user_id === holder.user_id &&
          row.document_version === receipt.version,
      );
    // Historical holder timestamps were written by the signing action. Preserve
    // that evidence without assigning a document version from a client-created row.
    if (!holderHasSignedMou(holder) || !holder.mou_holder_signed_at) continue;
    const signedAt = evidence ? receipt.signed_at : holder.mou_holder_signed_at;
    if (
      signatures.some(
        (sig) =>
          sig.program_holder_id === holder.id && Date.parse(sig.signed_at) === Date.parse(signedAt),
      )
    )
      continue;
    signatures.push({
      id: evidence?.id ?? holder.id,
      user_id: holder.user_id,
      program_holder_id: holder.id,
      signed_at: signedAt,
      signer_name: holder.mou_holder_name ?? null,
      signer_title: null,
      countersigned_at: null,
      organization_name: holder.organization_name ?? null,
      mou_version: evidence?.document_version ?? null,
      compensation_model: null,
      compensation_rate: null,
      supervisor_name: null,
      supervisor_license: null,
    });
  }
  signatures.sort((a, b) => b.signed_at.localeCompare(a.signed_at));
  return {
    data: signatures,
    count: signatures.length,
    error: linked.error || legacy.error || accepted.error,
  };
}
