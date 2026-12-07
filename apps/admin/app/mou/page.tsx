import { holderMouCountersigned, loadHolderMouSignatures } from '@/lib/program-holder/mou-signatures';
import { Metadata } from 'next';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import MouAdminClient from './MouAdminClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'MOU Management | Admin | Elevate For Humanity',
};

export default async function MOUPage({
  searchParams,
}: {
  searchParams: Promise<{ holder?: string }>;
}) {
  await requireRole(['admin']);
  const supabase = await requireAdminClient();
  const holder = (await searchParams).holder;
  const holderId =
    holder && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(holder) ? holder : undefined;
  const selected = holderId ? await supabase.from('program_holders').select('id,user_id,organization_name,mou_status,mou_admin_signed_at,features,mou_holder_signed_at,mou_holder_name').eq('id', holderId).maybeSingle()
    : { data: null, error: null };
  const signatureQuery = supabase
    .from('mou_signatures')
    .select(
      'id, signer_name, signer_title, signed_at, countersigned_at, organization_name, program_holder_id, mou_version, compensation_model, compensation_rate',
      { count: 'exact' },
    )
    .not('signed_at', 'is', null);

  const [
    { data: partnerMous, count: mouCount, error: mouError },
    { data: templates, error: templateError },
    { data: signatures, count: sigCount, error: signatureError },
    { data: partners, error: partnersError },
    { count: activeCount, error: activeError },
    { count: pendingCount, error: pendingError },
    { data: pendingHolders, error: pendingHoldersError },
    { data: sentRequests, error: sentRequestsError },
  ] = await Promise.all([
    supabase
      .from('partner_mous')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .limit(50),
    supabase
      .from('mou_templates')
      .select('id, name, title, content, version, is_active')
      .eq('is_active', true)
      .order('created_at', { ascending: false }),
    holderId ? loadHolderMouSignatures(supabase, selected.data ? [selected.data] : [])
      : signatureQuery.order('signed_at', { ascending: false }).limit(50),
    supabase.from('partners').select('id,name').order('name'),
    supabase.from('partner_mous').select('id', { count: 'exact', head: true }).eq('status', 'active'),
    supabase.from('partner_mous').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    supabase.from('program_holders').select('id,organization_name')
      .in('status', ['active', 'approved', 'approved_pending_mou'])
      .in('mou_status', ['pending', 'pending_signature'])
      .eq('mou_signed', false)
      .order('organization_name'),
    supabase.from('email_logs').select('metadata,sent_at')
      .eq('action', 'program_holder_mou_signature_request').eq('status', 'sent')
      .not('sent_at', 'is', null).order('sent_at', { ascending: false }),
  ]);

  const lastRequestByHolder = new Map<string, string>();
  for (const request of sentRequests ?? []) {
    const id = request.metadata?.program_holder_id;
    if (typeof id === 'string' && request.sent_at && !lastRequestByHolder.has(id)) {
      lastRequestByHolder.set(id, request.sent_at);
    }
  }
  const names = new Map((partners ?? []).map((partner) => [partner.id, partner.name]));
  return (
    <MouAdminClient
      filteredHolder={Boolean(holderId)}
      holderCountersignedAt={selected.data?.mou_admin_signed_at ?? null}
      holderCountersigned={Boolean(selected.data && holderMouCountersigned(selected.data))}
      unavailable={Boolean(
        selected.error || mouError ||
          templateError ||
          signatureError ||
          partnersError ||
          activeError || pendingError || pendingHoldersError || sentRequestsError
      )}
      partners={partners ?? []}
      partnerMous={(partnerMous ?? []).map((mou) => ({
        ...mou,
        partners: names.has(mou.partner_id) ? { name: names.get(mou.partner_id) } : null,
      }))}
      mouCount={mouError ? null : (mouCount ?? 0)}
      templates={templates ?? []}
      activeCount={activeError ? null : activeCount}
      pendingCount={pendingError ? null : pendingCount}
      pendingHolders={(pendingHolders ?? []).filter((holder) => !holderId || holder.id === holderId).map((holder) => ({
        ...holder,
        requestSentAt: lastRequestByHolder.get(holder.id) ?? null,
      }))}
      requestLogUnavailable={Boolean(sentRequestsError)}
      signatures={signatures ?? []}
      sigCount={signatureError ? null : (sigCount ?? 0)}
    />
  );
}
