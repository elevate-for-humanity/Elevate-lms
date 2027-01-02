-- 20260818222934_host_shop_verification_state_machine: record of the migration applied to production
-- under this version, reconstructed from the production migration
-- ledger (supabase_migrations.schema_migrations) on 2026-12-28 during
-- the ledger-reconciliation program.
--
-- Why this file exists: this version was applied directly to the
-- production project during the Jul-Dec 2026 direct-apply period and
-- no file existed in supabase/migrations, which the Supabase preview
-- check reports as "Remote migration versions not found in local
-- migrations directory." The statements below reproduce, in order,
-- the ledger's own recorded statements for this version (a
-- terminating semicolon is added where the ledger record omits one).
-- This file is a record, in the convention of the Dec-28 record
-- migrations (e.g. 20261228190000_record_can_access_lesson_function.sql).
-- It is not part of the reviewed release set, and applying it to
-- production changes nothing there: the version is already applied.

create or replace function public.evaluate_host_shop_verification(p_partner_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.partners%rowtype;
  required_count integer;
  slug_base text;
  slug_value text;
  now_ts timestamptz := now();
begin
  select * into p from public.partners where id = p_partner_id for update;
  if not found then return false; end if;

  select count(distinct document_type) into required_count
  from public.partner_documents
  where partner_id = p_partner_id
    and document_type in ('barbershop_license','salon_license','liability_insurance','workers_comp','supervisor_license','ein_letter');

  if coalesce(p.license_number,'') = ''
     or coalesce(p.supervisor_name,'') = ''
     or coalesce(p.supervisor_license_number,'') = ''
     or coalesce(p.supervisor_years_licensed,0) <= 0
     or coalesce(p.has_general_liability,false) = false
     or coalesce(p.can_supervise_and_verify,false) = false
     or coalesce(p.workers_comp_status,'') not in ('covered','exempt')
     or required_count < 5 then
    update public.partners
      set verification_status='pending',
          verification_details=jsonb_build_object(
            'required_documents_present', required_count,
            'required_documents_expected', 5,
            'method','deterministic_platform_validation',
            'evaluated_at',now_ts
          ),
          updated_at=now_ts
    where id=p_partner_id;
    return false;
  end if;

  slug_base := trim(both '-' from regexp_replace(lower(coalesce(p.dba,p.shop_name,p.name,'host-shop')), '[^a-z0-9]+', '-', 'g'));
  if slug_base = '' then slug_base := 'host-shop'; end if;
  slug_value := slug_base || '-' || substr(replace(p.id::text,'-',''),1,8);

  update public.partner_documents
    set status='accepted', reviewed_at=coalesce(reviewed_at,now_ts)
  where partner_id=p_partner_id
    and document_type in ('barbershop_license','salon_license','liability_insurance','workers_comp','supervisor_license','ein_letter')
    and status <> 'accepted';

  update public.partners
    set approval_status='approved',
        approved_at=coalesce(approved_at,now_ts),
        account_status='active',
        status='active',
        is_active=true,
        documents_verified=true,
        verification_status='verified',
        verification_details=jsonb_build_object(
          'required_documents_present',required_count,
          'required_documents_expected',5,
          'business_fields_verified',true,
          'supervisor_fields_verified',true,
          'insurance_declared',true,
          'workers_comp_status',p.workers_comp_status,
          'method','deterministic_platform_validation',
          'note','Platform validation confirms required structured fields and required uploaded evidence are present. External issuing-authority validation remains separately auditable where available.',
          'evaluated_at',now_ts
        ),
        public_slug=coalesce(public_slug,slug_value),
        public_profile_published_at=coalesce(public_profile_published_at,now_ts),
        updated_at=now_ts
  where id=p_partner_id;

  update public.host_shop_partnerships
    set status='active',
        directory_listing=true,
        directory_listing_at=coalesce(directory_listing_at,now_ts),
        updated_at=now_ts
  where partner_id=p_partner_id;

  update public.host_shop_applications a
    set status='approved',
        approved_at=coalesce(approved_at,now_ts),
        approved_by=coalesce(approved_by,'system_verification'),
        updated_at=now_ts
  where exists (
    select 1 from public.host_shop_partnerships h
    where h.application_id=a.id and h.partner_id=p_partner_id
  );

  return true;
end;
$$;
revoke all on function public.evaluate_host_shop_verification(uuid) from public, anon, authenticated;

create or replace function public.evaluate_host_shop_after_document_change()
returns trigger
language plpgsql
security definer
set search_path=public
as $$
begin
  perform public.evaluate_host_shop_verification(coalesce(new.partner_id,old.partner_id));
  return coalesce(new,old);
end;
$$;
revoke all on function public.evaluate_host_shop_after_document_change() from public, anon, authenticated;

drop trigger if exists trg_evaluate_host_shop_after_document_change on public.partner_documents;
create trigger trg_evaluate_host_shop_after_document_change
after insert or update of status,document_type,file_url on public.partner_documents
for each row execute function public.evaluate_host_shop_after_document_change();
