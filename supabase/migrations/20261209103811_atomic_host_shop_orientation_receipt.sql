-- A receipt is created only by the authenticated shop signer's server action.
-- No backfill, fabricated signature, occupation standard or completion is created.
do $migration$
begin
  if exists (
    select id from public.onboarding_signatures
    where id is not null group by id having count(*) > 1
  ) then
    raise exception 'HOST_SHOP_ORIENTATION_DUPLICATE_SIGNATURE_IDS';
  end if;
end;
$migration$;
create unique index if not exists onboarding_signatures_id_unique
  on public.onboarding_signatures(id);

create table public.host_shop_orientation_receipts (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null references public.partners(id),
  signer_subject_id uuid not null,
  signer_user_id uuid references public.profiles(id) on delete set null,
  orientation_version text not null,
  certification_cycle integer not null check (certification_cycle > 0),
  scope_hash text not null,
  signature_id uuid references public.onboarding_signatures(id) on delete set null,
  acknowledgment_id uuid references public.partner_policy_acknowledgments(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (partner_id, signer_subject_id, orientation_version, certification_cycle, scope_hash)
);
alter table public.host_shop_orientation_receipts enable row level security;
revoke all on public.host_shop_orientation_receipts from public, anon, authenticated;
grant select, insert on public.host_shop_orientation_receipts to service_role;

-- Every writer that can change orientation eligibility serializes on the same
-- partner row used by complete_host_shop_orientation.
create or replace function public.lock_host_shop_orientation_partner()
returns trigger language plpgsql security invoker set search_path = '' as $function$
declare
  v_old_partner uuid;
  v_new_partner uuid;
begin
  if tg_op <> 'INSERT' then v_old_partner := old.partner_id; end if;
  if tg_op <> 'DELETE' then v_new_partner := new.partner_id; end if;
  perform 1 from public.partners
    where id in (v_old_partner, v_new_partner)
    order by id for update;
  return case when tg_op = 'DELETE' then old else new end;
end;
$function$;

create or replace function public.lock_host_shop_orientation_placement()
returns trigger language plpgsql security invoker set search_path = '' as $function$
declare
  v_old_shop uuid;
  v_new_shop uuid;
begin
  if tg_op <> 'INSERT' then v_old_shop := old.shop_id; end if;
  if tg_op <> 'DELETE' then v_new_shop := new.shop_id; end if;
  perform 1 from public.partners p
    join public.shops s on s.partner_id=p.id
    where s.id in (v_old_shop, v_new_shop)
    order by p.id for update of p;
  return case when tg_op = 'DELETE' then old else new end;
end;
$function$;

create trigger lock_partner_documents_for_orientation
before insert or update or delete on public.partner_documents
for each row execute function public.lock_host_shop_orientation_partner();
create trigger lock_partner_program_access_for_orientation
before insert or update or delete on public.partner_program_access
for each row execute function public.lock_host_shop_orientation_partner();
create trigger lock_apprentice_placements_for_orientation
before insert or update or delete on public.apprentice_placements
for each row execute function public.lock_host_shop_orientation_placement();
create trigger lock_shops_for_orientation
before insert or update or delete on public.shops
for each row execute function public.lock_host_shop_orientation_partner();

revoke all on function public.lock_host_shop_orientation_partner() from public,anon,authenticated;
revoke all on function public.lock_host_shop_orientation_placement() from public,anon,authenticated;

create or replace function public.complete_host_shop_orientation(
  p_partner_id uuid, p_user_id uuid, p_signature_data text,
  p_ip_address text, p_user_agent text
) returns jsonb language plpgsql security invoker set search_path = '' as $function$
declare
  v_partner public.partners%rowtype;
  v_profile public.profiles%rowtype;
  v_payload jsonb := p_signature_data::jsonb;
  v_scope_hash text;
  v_scope jsonb;
  v_document_hash text;
  v_receipt public.host_shop_orientation_receipts%rowtype;
  v_latest_document public.partner_documents%rowtype;
  v_signature uuid;
  v_ack uuid;
  v_document jsonb;
  v_occupation jsonb;
  v_assigned text;
  v_program text;
  v_last_cycle integer;
  v_cycle integer;
  v_signed_at timestamptz := transaction_timestamp();
  v_policies text[] := array[
    'registered-standard-source-of-truth','competency-based-progression','required-rti',
    'mentor-ratio','probation','progressive-wage-schedule','paid-worker','no-revenue-guarantee',
    'truthful-ojl','geofence-integrity','wioa-authorization-required','no-double-billing',
    'transfer-credit-sponsor-approval'
  ];
begin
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
     coalesce(length(v_payload->>'contentAgreementVersion'),0) not between 1 and 100 or
     jsonb_typeof(v_payload->'policies') is distinct from 'array' or
     not (v_payload->'policies' @> to_jsonb(v_policies)) or
     jsonb_typeof(v_payload->'registeredOccupations') is distinct from 'array' or
     jsonb_typeof(v_payload->'evidenceDocuments') is distinct from 'array' then
    raise exception 'HOST_SHOP_ORIENTATION_INVALID_SIGNATURE';
  end if;
  if jsonb_array_length(v_payload->'registeredOccupations')=0 or
     jsonb_array_length(v_payload->'evidenceDocuments')=0 then
    raise exception 'HOST_SHOP_ORIENTATION_REQUIREMENTS_MISSING';
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_payload->'evidenceDocuments') d
    group by d->>'type' having count(*) > 1
  ) then raise exception 'HOST_SHOP_ORIENTATION_DOCUMENT_CHANGED'; end if;
  perform 1 from public.host_shop_content_agreements where partner_id=p_partner_id
    and version=v_payload->>'contentAgreementVersion' for share;
  if not found then raise exception 'HOST_SHOP_ORIENTATION_CONTENT_AGREEMENT_MISSING'; end if;

  for v_document in select value from jsonb_array_elements(v_payload->'evidenceDocuments') loop
    if nullif(v_document->>'id','') is null or nullif(v_document->>'type','') is null then
      raise exception 'HOST_SHOP_ORIENTATION_DOCUMENT_CHANGED';
    end if;
    select * into v_latest_document from public.partner_documents
      where partner_id=p_partner_id and document_type=v_document->>'type'
      order by uploaded_at desc nulls last, created_at desc nulls last, id desc
      limit 1 for share;
    if not found or v_latest_document.id::text is distinct from v_document->>'id' or
       lower(trim(v_latest_document.status)) not in ('accepted','approved','verified','complete','completed') or
       (v_latest_document.expiration_date is not null and v_latest_document.expiration_date::date<current_date) then
      raise exception 'HOST_SHOP_ORIENTATION_DOCUMENT_CHANGED';
    end if;
  end loop;
  for v_occupation in select value from jsonb_array_elements(v_payload->'registeredOccupations') loop
    perform 1 from public.apprenticeship_standard_versions where
      standard_key=v_occupation->>'standardVersionKey' and rapids_code=v_occupation->>'rapidsCode'
      and registration_number=v_payload->>'sponsorRegistration' and is_active=true for share;
    if not found then raise exception 'HOST_SHOP_ORIENTATION_STANDARD_CHANGED'; end if;
  end loop;

  for v_assigned in
    select value from jsonb_array_elements_text(
      case when jsonb_typeof(v_partner.programs)='array' then v_partner.programs else '[]'::jsonb end
    )
    union select v_partner.program_type where v_partner.program_type is not null
    union select coalesce(pr.slug,pa.program_id::text) from public.partner_program_access pa
      left join public.programs pr on pr.id::text=pa.program_id::text
      where pa.partner_id=p_partner_id and pa.revoked_at is null
    union select ap.program_slug from public.apprentice_placements ap
      join public.shops sh on sh.id=ap.shop_id
      where sh.partner_id=p_partner_id and sh.active=true and ap.status='active'
        and ap.program_slug is not null
  loop
    v_program := case lower(trim(v_assigned))
      when 'barber' then 'barber-apprenticeship'
      when 'barbershop' then 'barber-apprenticeship'
      when 'barber-apprenticeship' then 'barber-apprenticeship'
      when 'cosmetology' then 'cosmetology-apprenticeship'
      when 'salon' then 'cosmetology-apprenticeship'
      when 'cosmetology-apprenticeship' then 'cosmetology-apprenticeship'
      when 'esthetician' then 'esthetician-apprenticeship'
      when 'esthetics' then 'esthetician-apprenticeship'
      when 'esthetics-apprenticeship' then 'esthetician-apprenticeship'
      when 'esthetician-apprenticeship' then 'esthetician-apprenticeship'
      when 'nail' then 'nail-tech-apprenticeship'
      when 'nail_technician' then 'nail-tech-apprenticeship'
      when 'nail-technician' then 'nail-tech-apprenticeship'
      when 'nail-technician-apprenticeship' then 'nail-tech-apprenticeship'
      when 'nail-tech-apprenticeship' then 'nail-tech-apprenticeship'
      when 'manicurist-apprenticeship' then 'nail-tech-apprenticeship'
      else null end;
    if v_program is not null and not exists (
      select 1 from jsonb_array_elements(v_payload->'registeredOccupations') o
      where o->>'programSlug'=v_program
    ) then raise exception 'HOST_SHOP_ORIENTATION_OCCUPATION_MISSING:%',v_program; end if;
  end loop;

  v_scope := (v_payload-'signedAt'-'signerName') || jsonb_build_object(
    'registeredOccupations',(select jsonb_agg(o order by o->>'standardVersionKey') from jsonb_array_elements(v_payload->'registeredOccupations') o),
    'evidenceDocuments',(select jsonb_agg(d order by d->>'type',d->>'id') from jsonb_array_elements(v_payload->'evidenceDocuments') d),
    'policies',(select jsonb_agg(p order by p::text) from jsonb_array_elements(v_payload->'policies') p)
  );
  v_scope_hash := encode(sha256(convert_to(v_scope::text,'UTF8')),'hex');
  select coalesce(max(certification_cycle),0) into v_last_cycle
    from public.host_shop_orientation_receipts where partner_id=p_partner_id;
  v_cycle := case when v_partner.onboarding_completed then greatest(v_last_cycle,1) else v_last_cycle+1 end;
  select * into v_receipt from public.host_shop_orientation_receipts
    where partner_id=p_partner_id and signer_subject_id=p_user_id
      and orientation_version=v_payload->>'orientationVersion'
      and certification_cycle=v_cycle and scope_hash=v_scope_hash;
  if found then
    if v_partner.onboarding_completed is distinct from true or v_receipt.signature_id is null or not exists (
      select 1 from public.onboarding_signatures where id=v_receipt.signature_id and is_valid=true
    ) then raise exception 'HOST_SHOP_ORIENTATION_RECEIPT_CONFLICT'; end if;
    return jsonb_build_object('signature_id',v_receipt.signature_id,
      'acknowledgment_id',v_receipt.acknowledgment_id,'completed',true,'replayed',true,
      'certification_cycle',v_cycle);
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
  insert into public.host_shop_orientation_receipts(partner_id,signer_subject_id,signer_user_id,
    orientation_version,certification_cycle,scope_hash,signature_id,acknowledgment_id)
  values(p_partner_id,p_user_id,p_user_id,v_payload->>'orientationVersion',v_cycle,v_scope_hash,v_signature,v_ack);
  return jsonb_build_object('signature_id',v_signature,'acknowledgment_id',v_ack,
    'completed',true,'replayed',false,'certification_cycle',v_cycle);
end;
$function$;
revoke all on function public.complete_host_shop_orientation(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.complete_host_shop_orientation(uuid,uuid,text,text,text) to service_role;
