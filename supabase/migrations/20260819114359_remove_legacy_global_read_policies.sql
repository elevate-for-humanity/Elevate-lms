-- 20260819114359_remove_legacy_global_read_policies: record of the migration applied to production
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

begin;

drop policy if exists auth_read_employer_applications on public.employer_applications;
drop policy if exists auth_read_program_holder_applications on public.program_holder_applications;
drop policy if exists auth_read_staff_applications on public.staff_applications;

drop policy if exists "Allow authenticated reads" on public.inquiries;
drop policy if exists inquiries_staff_read on public.inquiries;
create policy inquiries_staff_read
on public.inquiries
for select
to authenticated
using (
  exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role in ('admin', 'super_admin', 'staff', 'org_admin')
  )
);

drop policy if exists auth_read_certificates on public.certificates;
drop policy if exists auth_read_user_resumes on public.user_resumes;
drop policy if exists auth_read_user_achievements on public.user_achievements;

revoke select on public.applications from anon;
revoke select on public.inquiries from anon;
revoke select on public.license_agreement_acceptances from anon;
revoke select on public.user_resumes from anon;
revoke select on public.user_achievements from anon;

revoke select, update, delete, truncate, references, trigger on public.employer_applications from anon;
revoke select, update, delete, truncate, references, trigger on public.program_holder_applications from anon;
revoke select, update, delete, truncate, references, trigger on public.staff_applications from anon;

commit;
