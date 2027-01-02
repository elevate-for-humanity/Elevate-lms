-- 20260819114204_production_security_acceptance_hardening: record of the migration applied to production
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

-- Production acceptance hardening: remove accidental public access to PII,
-- license/billing records, tax-return payloads, and internal SECURITY DEFINER RPCs.
-- Public domain resolution and tax-return status lookup remain intentionally
-- exposed through narrow RPCs; their backing tables remain protected.

begin;

drop policy if exists "Users can view own applications" on public.career_applications;
drop policy if exists auth_read_career_applications on public.career_applications;
drop policy if exists career_applications_owner_or_staff_select on public.career_applications;

create policy career_applications_owner_or_staff_select
on public.career_applications
for select
to authenticated
using (
  user_id = auth.uid()
  or exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role in ('admin', 'super_admin', 'staff')
  )
);

revoke all on function public.start_application(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.start_application(uuid, text, text, text, text) to service_role;

revoke all on function public.submit_application(uuid, boolean) from public, anon, authenticated;
grant execute on function public.submit_application(uuid, boolean) to service_role;

drop policy if exists licenses_select on public.licenses;

drop policy if exists sfc_tax_returns_anon_tracking on public.sfc_tax_returns;
drop policy if exists sfc_returns_read_authenticated on public.sfc_tax_returns;
drop policy if exists sfc_tax_returns_service_all on public.sfc_tax_returns;

revoke all on function public.enforce_single_registered_apprenticeship_course() from public, anon, authenticated;
grant execute on function public.enforce_single_registered_apprenticeship_course() to service_role;

revoke all on function public.use_notification_token(text) from public, anon, authenticated;
grant execute on function public.use_notification_token(text) to service_role;

alter function public.get_latest_published_version(uuid) security invoker;
grant execute on function public.get_latest_published_version(uuid) to anon, authenticated, service_role;

alter function public.recommend_certifying_body(text, text) security invoker;
revoke all on function public.recommend_certifying_body(text, text) from public, anon;
grant execute on function public.recommend_certifying_body(text, text) to authenticated, service_role;

revoke all on function public.sfc_get_status(text) from public;
grant execute on function public.sfc_get_status(text) to anon, authenticated, service_role;

revoke all on function public.get_tenant_by_domain(text) from public;
grant execute on function public.get_tenant_by_domain(text) to anon, authenticated, service_role;

commit;
