-- 20260924084739_host_shop_apprenticeship_dashboard_access: record of the migration applied to production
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

-- Host-shop apprenticeship portal access.
-- Reuses the canonical host_shops, host_shop_apprentices, apprenticeship standards and OJT signoff tables.

create policy "host_shop_owners_read_apprenticeship_standards"
on public.apprenticeship_standard_competencies
for select to authenticated
using (
  exists (select 1 from public.host_shops hs where hs.owner_id = auth.uid())
);

create policy "host_shop_owners_read_assigned_signoffs"
on public.ojt_competency_signoffs
for select to authenticated
using (
  exists (
    select 1
    from public.host_shop_apprentices hsa
    join public.host_shops hs on hs.id = hsa.host_shop_id
    where hsa.apprentice_id = ojt_competency_signoffs.student_id
      and hs.owner_id = auth.uid()
  )
);

create policy "host_shop_owners_insert_assigned_signoffs"
on public.ojt_competency_signoffs
for insert to authenticated
with check (
  exists (
    select 1
    from public.host_shop_apprentices hsa
    join public.host_shops hs on hs.id = hsa.host_shop_id
    where hsa.apprentice_id = ojt_competency_signoffs.student_id
      and hs.owner_id = auth.uid()
  )
);

create policy "host_shop_owners_read_assigned_service_logs"
on public.apprentice_service_logs
for select to authenticated
using (
  exists (
    select 1
    from public.enrollments e
    join public.host_shop_apprentices hsa on hsa.apprentice_id = e.user_id
    join public.host_shops hs on hs.id = hsa.host_shop_id
    where e.id = apprentice_service_logs.enrollment_id
      and hs.owner_id = auth.uid()
  )
);
