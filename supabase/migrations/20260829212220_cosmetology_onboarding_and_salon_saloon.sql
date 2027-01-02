-- 20260829212220_cosmetology_onboarding_and_salon_saloon: record of the migration applied to production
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

-- Configure cosmetology apprentice onboarding and connect the cataloged Salon Saloon host site.
-- Compliance approvals remain pending until staff verifies the partner, supervisor, and MOU.

insert into public.apprentice_document_types
  (program_slug, document_type, name, description, is_required, accepted_formats, max_file_size_mb, display_order)
values
  ('cosmetology-apprenticeship', 'government_id', 'Government-Issued Photo ID',
   'Valid driver license, state ID, or passport showing the learner name, date of birth, and photo.',
   true, array['pdf','jpg','jpeg','png'], 10, 1),
  ('cosmetology-apprenticeship', 'social_security_card', 'Social Security Card or ITIN Letter',
   'SSN card or IRS ITIN assignment letter used for employment and apprenticeship records.',
   true, array['pdf','jpg','jpeg','png'], 10, 2),
  ('cosmetology-apprenticeship', 'proof_of_age', 'Proof of Age',
   'Birth certificate, passport, or government ID showing date of birth.',
   true, array['pdf','jpg','jpeg','png'], 10, 3),
  ('cosmetology-apprenticeship', 'apprenticeship_agreement', 'Signed Apprenticeship Agreement',
   'Apprenticeship agreement signed by every required party. Staff-only agreements are not learner documents.',
   true, array['pdf'], 20, 4),
  ('cosmetology-apprenticeship', 'employer_verification', 'Host Salon Employment Verification',
   'Host salon confirmation of employment, supervisor, wage, and start date.',
   true, array['pdf','jpg','jpeg','png'], 10, 5),
  ('cosmetology-apprenticeship', 'proof_of_address', 'Proof of Residence',
   'Recent utility bill, bank statement, signed lease, or government mail showing the learner name and address.',
   true, array['pdf','jpg','jpeg','png'], 10, 6),
  ('cosmetology-apprenticeship', 'high_school_diploma', 'High School Diploma or GED',
   'Diploma, GED certificate, or official transcript showing completion.',
   true, array['pdf','jpg','jpeg','png'], 10, 7),
  ('cosmetology-apprenticeship', 'transfer_hours_documentation', 'Transfer Hours Documentation (if applicable)',
   'Official evidence of prior training or apprenticeship hours. Required only when transfer credit is requested.',
   false, array['pdf','jpg','jpeg','png'], 20, 8)
on conflict (program_slug, document_type) do update set
  name = excluded.name,
  description = excluded.description,
  is_required = excluded.is_required,
  accepted_formats = excluded.accepted_formats,
  max_file_size_mb = excluded.max_file_size_mb,
  display_order = excluded.display_order;

do $$
declare
  v_partner_id uuid;
  v_shop_id uuid;
  v_tenant_id uuid := '6ba71334-58f4-4104-9b2a-5114f2a7614c';
  v_logan_id uuid := '148d8403-1b6d-41fa-a0e9-7c92ffb6cd75';
begin
  select id into v_partner_id
  from public.partners
  where lower(coalesce(dba, name, shop_name, '')) = 'salon saloon'
  order by created_at
  limit 1;

  -- Do not manufacture the required partner owner/contact fields. The shop can
  -- be linked as pending while the separate partner compliance record is completed.

  select id into v_shop_id
  from public.shops
  where partner_id = v_partner_id or lower(name) = 'salon saloon'
  order by created_at
  limit 1;

  if v_shop_id is null then
    insert into public.shops
      (name, address1, city, state, zip, phone, active, tenant_id, partner_id)
    values
      ('Salon Saloon', '1740 S Bend Ave, Suite A', 'South Bend', 'IN', '46637',
       '(269) 240-7923', true, v_tenant_id, v_partner_id)
    returning id into v_shop_id;
  end if;

  if not exists (
    select 1 from public.apprentice_placements
    where student_id = v_logan_id and program_slug = 'cosmetology-apprenticeship'
      and status in ('pending','active')
  ) then
    insert into public.apprentice_placements
      (student_id, program_slug, shop_id, status, start_date, tenant_id)
    values
      (v_logan_id, 'cosmetology-apprenticeship', v_shop_id, 'pending', current_date, v_tenant_id);
  else
    update public.apprentice_placements
    set shop_id = v_shop_id, updated_at = now()
    where student_id = v_logan_id and program_slug = 'cosmetology-apprenticeship'
      and status in ('pending','active');
  end if;
end $$;
