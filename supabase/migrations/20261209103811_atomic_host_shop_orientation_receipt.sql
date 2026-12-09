-- A receipt is created only by the authenticated shop signer's server action.
-- No backfill, fabricated signature, occupation standard or completion is created.
create table public.host_shop_orientation_receipts (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null references public.partners(id),
  signer_user_id uuid not null references public.profiles(id),
  orientation_version text not null,
  scope_hash text not null,
  signature_id uuid not null references public.onboarding_signatures(id),
  acknowledgment_id uuid not null references public.partner_policy_acknowledgments(id),
  created_at timestamptz not null default now(),
  unique (partner_id, signer_user_id, orientation_version, scope_hash)
);
alter table public.host_shop_orientation_receipts enable row level security;
revoke all on public.host_shop_orientation_receipts from public, anon, authenticated;
grant select, insert on public.host_shop_orientation_receipts to service_role;

create or replace function public.complete_host_shop_orientation(
  p_partner_id uuid, p_user_id uuid, p_signature_data text,
  p_ip_address text, p_user_agent text
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_partner public.partners%rowtype;
  v_profile public.profiles%rowtype;
  v_payload jsonb := p_signature_data::jsonb;
  v_scope_hash text;
  v_scope jsonb;
  v_document_hash text;
  v_receipt public.host_shop_orientation_receipts%rowtype;
  v_signature uuid;
  v_ack uuid;
  v_document jsonb;
  v_occupation jsonb;
  v_required_type text;
  v_assigned text;
  v_program text;
  v_signed_at timestamptz := transaction_timestamp();
  v_policies text[] := array[
    'registered-standard-source-of-truth','competency-based-progression','required-rti',
    'mentor-ratio','probation','progressive-wage-schedule','paid-worker','no-revenue-guarantee',
    'truthful-ojl','geofence-integrity','wioa-authorization-required','no-double-billing',
    'transfer-credit-sponsor-approval'
  ];
begin
  -- Only the server-held service role can call this function. No definer escalation.
  select * into v_partner from public.partners where id=p_partner_id for update;
  if not found or v_partner.status is distinct from 'active' or
     v_partner.approval_status is distinct from 'approved' or
     v_partner.is_active is false or v_partner.mou_signed is distinct from true then
    raise exception 'HOST_SHOP_ORIENTATION_PARTNER_NOT_READY';
  end if;
  select * into v_profile from public.profiles where id=p_user_id for share;
  if not found or v_profile.is_active is false or v_profile.suspended is true or
     lower(v_profile.role) in ('admin','super_admin','superadmin','org_admin') then
    raise exception 'HOST_SHOP_ORIENTATION_SIGNER_FORBIDDEN';
  end if;
  perform 1 from public.partner_users where partner_id=p_partner_id and user_id=p_user_id
    and status='active' and role in ('owner','partner_admin','admin') for share;
  if not found then raise exception 'HOST_SHOP_ORIENTATION_SIGNER_FORBIDDEN'; end if;
  if v_payload->>'partnerId' is distinct from p_partner_id::text or
     v_payload->>'signerUserId' is distinct from p_user_id::text or
     nullif(trim(v_profile.full_name),'') is null or
     lower(trim(v_payload->>'signerName')) is distinct from lower(trim(v_profile.full_name)) or
     coalesce(length(v_payload->>'orientationVersion'),0) not between 1 and 100 or
     jsonb_typeof(v_payload->'policies') is distinct from 'array' or
     not (v_payload->'policies' @> to_jsonb(v_policies)) or
     jsonb_typeof(v_payload->'registeredOccupations') is distinct from 'array' or
     jsonb_typeof(v_payload->'evidenceDocuments') is distinct from 'array' then
    raise exception 'HOST_SHOP_ORIENTATION_INVALID_SIGNATURE';
  end if;
  if jsonb_array_length(v_payload->'registeredOccupations')=0 or
     jsonb_array_length(v_payload->'evidenceDocuments')<5 then
    raise exception 'HOST_SHOP_ORIENTATION_REQUIREMENTS_MISSING';
  end if;
  perform 1 from public.host_shop_content_agreements where partner_id=p_partner_id
    and version='2026-11-02-v1' for share;
  if not found then raise exception 'HOST_SHOP_ORIENTATION_CONTENT_AGREEMENT_MISSING'; end if;

  -- Recheck authoritative evidence inside the same transaction as completion.
  for v_document in select value from jsonb_array_elements(v_payload->'evidenceDocuments') loop
    perform 1 from public.partner_documents where id=(v_document->>'id')::uuid
      and partner_id=p_partner_id and document_type=v_document->>'type'
      and lower(trim(status)) in ('accepted','approved','verified','complete','completed')
      and nullif(trim(file_url),'') is not null
      and (expiration_date is null or expiration_date::date>=current_date) for share;
    if not found then raise exception 'HOST_SHOP_ORIENTATION_DOCUMENT_CHANGED'; end if;
  end loop;
  foreach v_required_type in array array['ein_letter','workers_comp','liability_insurance','supervisor_license'] loop
    if not exists (select 1 from jsonb_array_elements(v_payload->'evidenceDocuments') d
      where d->>'type'=v_required_type) then
      raise exception 'HOST_SHOP_ORIENTATION_DOCUMENT_MISSING:%',v_required_type;
    end if;
  end loop;
  if not exists (select 1 from jsonb_array_elements(v_payload->'evidenceDocuments') d
    where d->>'type' in ('barbershop_license','salon_license')) then
    raise exception 'HOST_SHOP_ORIENTATION_ESTABLISHMENT_MISSING';
  end if;
  for v_occupation in select value from jsonb_array_elements(v_payload->'registeredOccupations') loop
    perform 1 from public.apprenticeship_standard_versions where
      standard_key=v_occupation->>'standardVersionKey' and rapids_code=v_occupation->>'rapidsCode'
      and registration_number=v_payload->>'sponsorRegistration' and is_active=true for share;
    if not found then raise exception 'HOST_SHOP_ORIENTATION_STANDARD_CHANGED'; end if;
  end loop;

  -- No assigned occupation may be certified via another occupation's contract.
  for v_assigned in
    select value from jsonb_array_elements_text(coalesce(v_partner.programs,'[]'::jsonb))
    union select v_partner.program_type where v_partner.program_type is not null
    union select coalesce(pr.slug,pa.program_id::text) from public.partner_program_access pa
      left join public.programs pr on pr.id::text=pa.program_id::text
      where pa.partner_id=p_partner_id and pa.revoked_at is null
    union select ap.program_slug from public.apprentice_placements ap
      join public.shops sh on sh.id=ap.shop_id
      where sh.partner_id=p_partner_id and sh.active=true and ap.status='active'
        and ap.program_slug is not null
  loop
    v_program := case lower(v_assigned)
      when 'barber' then 'barber-apprenticeship' when 'barbershop' then 'barber-apprenticeship'
      when 'cosmetology' then 'cosmetology-apprenticeship' when 'salon' then 'cosmetology-apprenticeship'
      when 'esthetician' then 'esthetician-apprenticeship' when 'esthetics-apprenticeship' then 'esthetician-apprenticeship'
      when 'nail' then 'nail-technician-apprenticeship' when 'nail_technician' then 'nail-technician-apprenticeship'
      when 'nail-tech-apprenticeship' then 'nail-technician-apprenticeship'
      when 'manicurist-apprenticeship' then 'nail-technician-apprenticeship'
      else lower(v_assigned) end;
    if v_program='beauty-multi-program' then continue; end if;
    if not exists (select 1 from jsonb_array_elements(v_payload->'registeredOccupations') o
      where o->>'programSlug'=v_program) then
      raise exception 'HOST_SHOP_ORIENTATION_OCCUPATION_MISSING:%',v_program;
    end if;
  end loop;

  -- Query order is not signing intent: normalize set-like arrays on retry.
  v_scope := (v_payload-'signedAt') || jsonb_build_object(
    'registeredOccupations',(select jsonb_agg(o order by o->>'standardVersionKey') from jsonb_array_elements(v_payload->'registeredOccupations') o),
    'evidenceDocuments',(select jsonb_agg(d order by d->>'type',d->>'id') from jsonb_array_elements(v_payload->'evidenceDocuments') d),
    'policies',(select jsonb_agg(p order by p::text) from jsonb_array_elements(v_payload->'policies') p)
  );
  v_scope_hash := encode(sha256(convert_to(v_scope::text,'UTF8')),'hex');
  select * into v_receipt from public.host_shop_orientation_receipts
    where partner_id=p_partner_id and signer_user_id=p_user_id
      and orientation_version=v_payload->>'orientationVersion' and scope_hash=v_scope_hash;
  if found then
    if v_partner.onboarding_completed is distinct from true or not exists (
      select 1 from public.onboarding_signatures where id=v_receipt.signature_id and is_valid=true
    ) then raise exception 'HOST_SHOP_ORIENTATION_RECEIPT_CONFLICT'; end if;
    return jsonb_build_object('signature_id',v_receipt.signature_id,
      'acknowledgment_id',v_receipt.acknowledgment_id,'completed',true,'replayed',true);
  end if;
  v_document_hash := encode(sha256(convert_to(p_signature_data,'UTF8')),'hex');
  insert into public.onboarding_signatures(user_id,signature_data,signed_at,role,signature_type,
    document_version,document_hash,ip_address,user_agent,is_valid)
  values(p_user_id,p_signature_data,v_signed_at,'host_shop','host_shop_orientation',
    v_payload->>'orientationVersion',v_document_hash,p_ip_address,p_user_agent,true) returning id into v_signature;
  insert into public.partner_policy_acknowledgments(shop_name,signer_name,policies_acknowledged,
    acknowledged_at,ip_address,user_agent)
  values(v_partner.name,v_payload->>'signerName',v_policies || array[
    'orientation-version:'||(v_payload->>'orientationVersion'),'document-hash:'||v_document_hash
  ] || array(select 'registered-standard:'||(o->>'standardVersionKey')
      from jsonb_array_elements(v_payload->'registeredOccupations') o),
    v_signed_at,p_ip_address,p_user_agent) returning id into v_ack;
  update public.partners set onboarding_completed=true,
    onboarding_step='orientation_complete:'||(v_payload->>'orientationVersion'),updated_at=v_signed_at
    where id=p_partner_id;
  insert into public.host_shop_orientation_receipts(partner_id,signer_user_id,orientation_version,
    scope_hash,signature_id,acknowledgment_id)
  values(p_partner_id,p_user_id,v_payload->>'orientationVersion',v_scope_hash,v_signature,v_ack);
  return jsonb_build_object('signature_id',v_signature,'acknowledgment_id',v_ack,'completed',true,'replayed',false);
end;
$$;
revoke all on function public.complete_host_shop_orientation(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.complete_host_shop_orientation(uuid,uuid,text,text,text) to service_role;
