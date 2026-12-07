import type { SupabaseClient } from '@supabase/supabase-js';
import { ACHIEVE_HOLDER_ID } from './achieve-holder';

type Holder = { id: string; user_id: string | null; organization_name?: string | null };
const fields = 'id,user_id,signer_name,signer_title,signed_at,countersigned_at,organization_name,program_holder_id,mou_version,compensation_model,compensation_rate';

export function holderAgreementVersion(holderId: string, version: string | null): boolean {
  return version === `3.0-${holderId}` ||
    (holderId === ACHIEVE_HOLDER_ID && /^achieve-cna-mou-[0-9a-f]{64}-[0-9a-f-]{36}$/i.test(version || ''));
}

export async function loadHolderMouSignatures(db: SupabaseClient, holders: Holder[]) {
  const ids = holders.map((holder) => holder.id);
  const users = [...new Set(holders.map((holder) => holder.user_id).filter((id): id is string => Boolean(id)))];
  const [linked, legacy, accepted] = await Promise.all([
    ids.length ? db.from('mou_signatures').select(fields).in('program_holder_id', ids).not('signed_at', 'is', null) : { data: [], error: null },
    users.length ? db.from('mou_signatures').select(fields).is('program_holder_id', null).in('user_id', users).not('signed_at', 'is', null) : { data: [], error: null },
    users.length ? db.from('license_agreement_acceptances').select('id,user_id,document_version,accepted_at,signer_name')
      .eq('agreement_type', 'program_holder_mou').in('user_id', users) : { data: [], error: null },
  ]);
  const signatures = [...(linked.data || [])];
  for (const holder of holders) {
    if (!holder.user_id) continue;
    for (const row of legacy.data || []) {
      if (row.user_id === holder.user_id && holderAgreementVersion(holder.id, row.mou_version))
        signatures.push({ ...row, program_holder_id: holder.id });
    }
    for (const row of accepted.data || []) {
      if (row.user_id !== holder.user_id || !holderAgreementVersion(holder.id, row.document_version)) continue;
      if (signatures.some((sig) => sig.program_holder_id === holder.id && sig.mou_version === row.document_version && sig.signed_at === row.accepted_at)) continue;
      signatures.push({ id: row.id, user_id: row.user_id, program_holder_id: holder.id, signed_at: row.accepted_at,
        signer_name: row.signer_name, signer_title: null, countersigned_at: null, organization_name: holder.organization_name ?? null,
        mou_version: row.document_version, compensation_model: null, compensation_rate: null });
    }
  }
  signatures.sort((a, b) => b.signed_at.localeCompare(a.signed_at));
  return { data: signatures, count: signatures.length, error: linked.error || legacy.error || accepted.error };
}
