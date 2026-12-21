-- Host Site publication must require an authorized approval decision.
-- Document completeness/verification may prepare a record for review, but it must
-- never create apprenticeship approval, publish a Host Site, or queue RAPIDS work.

create or replace function public.evaluate_host_shop_verification(p_partner_id uuid)
returns boolean
language plpgsql
security definer
set search_path=public
as $$
declare
  p public.partners%rowtype;
  required_count integer;
  now_ts timestamptz:=now();
begin
  select * into p from public.partners where id=p_partner_id for update;
  if not found then return false; end if;

  select count(distinct document_type) into required_count
  from public.partner_documents
  where partner_id=p_partner_id
    and document_type in ('barbershop_license','salon_license','liability_insurance','workers_comp','supervisor_license','ein_letter');

  if coalesce(p.license_number,'')=''
     or coalesce(p.supervisor_name,'')=''
     or coalesce(p.supervisor_license_number,'')=''
     or coalesce(p.supervisor_years_licensed,0)<=0
     or coalesce(p.has_general_liability,false)=false
     or coalesce(p.can_supervise_and_verify,false)=false
     or coalesce(p.workers_comp_status,'') not in ('covered','exempt')
     or required_count<5 then
    update public.partners
       set verification_status='pending',
           verification_details=jsonb_build_object(
             'required_documents_present',required_count,
             'required_documents_expected',5,
             'method','deterministic_platform_validation',
             'approval_effect','none',
             'evaluated_at',now_ts
           ),
           updated_at=now_ts
     where id=p_partner_id;
    return false;
  end if;

  update public.partners
     set verification_status='ready_for_review',
         documents_verified=true,
         verification_details=jsonb_build_object(
           'required_documents_present',required_count,
           'required_documents_expected',5,
           'business_fields_present',true,
           'supervisor_fields_present',true,
           'insurance_declared',true,
           'workers_comp_status',p.workers_comp_status,
           'method','deterministic_platform_validation',
           'approval_effect','none',
           'note','Structured fields and required uploaded evidence are complete. Authorized Host Site approval is still required before public listing or RAPIDS action.',
           'evaluated_at',now_ts
         ),
         updated_at=now_ts
   where id=p_partner_id;

  return true;
end;
$$;

revoke all on function public.evaluate_host_shop_verification(uuid) from public,anon,authenticated;

-- Remove any publication/RAPIDS side effect that was tied merely to automatic
-- approval state changes. Authorized approval workflows may explicitly queue RAPIDS.
drop trigger if exists trg_enqueue_approved_host_shop_for_rapids on public.partners;


grant execute on function public.evaluate_host_shop_verification(uuid) to service_role;

-- Document acceptance must not grant a pending host a full account. Preserve
-- the previous activation rule for unrelated partners.
create or replace function public.auto_activate_partner()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.status = 'accepted' and not exists (
    select 1 from public.partners p
    where p.id = new.partner_id and p.approval_status is distinct from 'approved'
      and (exists (select 1 from public.host_shop_applications a where a.id=p.partner_application_id)
        or exists (select 1 from public.host_shop_partnerships h where h.partner_id=p.id))
  ) then
    if public.check_partner_document_completion(new.partner_id) then
      update public.partners set account_status='active', updated_at=now()
      where id=new.partner_id and account_status not in ('active','restricted','suspended');
    end if;
  end if;
  return new;
end;
$$;

-- A single transaction binds the human decision to the submitted evidence,
-- owner, tenant and open queue row. A conflict rolls back every write.
create or replace function public.resolve_host_shop_review(
  p_queue uuid, p_actor uuid, p_action text, p_reason text, p_checked boolean
) returns uuid language plpgsql security invoker set search_path=public as $$
declare
  q public.review_queue%rowtype;
  a public.host_shop_applications%rowtype;
  p public.partners%rowtype;
  h public.host_shop_partnerships%rowtype;
  actor_tenant uuid;
  evidence_count int;
begin
  select tenant_id into strict actor_tenant from public.profiles
    where id=p_actor and role in ('staff','admin','super_admin') for share;
  select * into strict q from public.review_queue
    where id=p_queue and queue_type='host_shop_review' and subject_type='host_shop_application'
      and (assigned_to is null or assigned_to=p_actor) for update;
  select * into strict p from public.partners where partner_application_id=q.subject_id for update;
  select * into strict a from public.host_shop_applications where id=q.subject_id
    and lower(email)=lower(p.contact_email) for update;
  select hp.* into strict h from public.host_shop_partnerships hp
    join public.shops s on s.id=hp.shop_id and s.partner_id=p.id and s.tenant_id=actor_tenant
    join public.partner_users pu on pu.user_id=hp.owner_id and pu.partner_id=p.id
    where hp.partner_id=p.id and hp.application_id=a.id and hp.owner_id<>p_actor
      and pu.role='partner_admin' and pu.status='active' for update of hp,s,pu;

  if q.status='resolved' and q.resolved_by=p_actor and
     ((p_action='approve' and p_checked is true and p_reason is null
       and a.status='approved' and a.approved_by=p_actor::text
       and p.approval_status='approved' and p.approved_by=p_actor
       and p.account_status='active' and h.status='active')
     or (p_action='reject' and a.status='rejected' and p_reason=a.rejected_reason)) then
    return a.id;
  end if;
  if coalesce(q.status,'') not in ('open','in_progress','escalated') or coalesce(a.status,'') not in ('submitted','reviewed')
    or p.status is distinct from 'active' or p.account_status is distinct from 'conditional_access'
    or p.approval_status is distinct from 'pending' or h.status is distinct from 'pending' then
    raise exception 'Host shop review changed';
  end if;
  if p_action='approve' and p_checked is true and p_reason is null then
    if coalesce(a.application_fee_status,'') not in ('not_required','paid')
       or (a.intake->'acknowledgements') is distinct from
          '{"mou":true,"verificationConsent":true,"signatureCertification":true}'::jsonb
       or nullif(trim(a.intake#>>'{authorizedSigner,name}'),'') is null
       or nullif(trim(a.intake#>>'{authorizedSigner,signedAt}'),'') is null
       or public.evaluate_host_shop_verification(p.id) is not true then
      raise exception 'Incomplete host shop evidence';
    end if;
    -- Require the five distinct files belonging to this submission, not
    -- five arbitrary document types attached to the partner.
    perform 1 from public.partner_documents where partner_id=p.id for update;
    select count(distinct d.file_url) into evidence_count
    from public.partner_documents d
    join storage.objects o on o.bucket_id='documents' and o.name=d.file_url
    where d.partner_id=p.id and d.storage_bucket='documents' and d.status in ('pending','accepted','verified')
      and (d.expiration_date is null or d.expiration_date>=current_date)
      and d.file_url = case d.document_type
        when 'barbershop_license' then a.license_info->>'shopLicenseDocument'
        when 'salon_license' then a.license_info->>'shopLicenseDocument'
        when 'liability_insurance' then a.license_info->>'liabilityInsuranceDocument'
        when 'workers_comp' then a.license_info->>'workersCompDocument'
        when 'supervisor_license' then a.license_info#>>'{supervisor,licenseDocument}'
        when 'ein_letter' then a.license_info->>'einDocument'
      end;
    if evidence_count<>5 then raise exception 'Missing or expired host documents'; end if;
    update public.host_shop_applications set status='approved',approved_by=p_actor::text,approved_at=now(),updated_at=now() where id=a.id;
    update public.partners set approval_status='approved',approved_by=p_actor,approved_at=now(),account_status='active',updated_at=now() where id=p.id;
    update public.host_shop_partnerships set status='active',metadata=coalesce(metadata,'{}')||'{"conditional_access":false}'::jsonb,updated_at=now() where id=h.id;
  elsif p_action='reject' and nullif(trim(p_reason),'') is not null then
    update public.host_shop_applications set status='rejected',rejected_reason=p_reason,rejected_at=now(),updated_at=now() where id=a.id;
    update public.partners set approval_status='rejected',account_status='restricted',updated_at=now() where id=p.id;
    update public.host_shop_partnerships set status='suspended',portal_access_enabled=false,updated_at=now() where id=h.id;
  else
    raise exception 'Explicit staff decision required';
  end if;
  update public.review_queue set status='resolved',resolved_by=p_actor,resolved_at=now(),
    resolution=case when p_action='approve' then 'Host shop evidence and fit reviewed and approved' else p_reason end where id=q.id;
  return a.id;
end;
$$;
revoke all on function public.resolve_host_shop_review(uuid,uuid,text,text,boolean) from public,anon,authenticated;
grant execute on function public.resolve_host_shop_review(uuid,uuid,text,text,boolean) to service_role;
