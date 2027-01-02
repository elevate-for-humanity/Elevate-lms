-- 20260924091557_harden_rls_tables_without_policies: record of the migration applied to production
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

do $$
declare t text;
begin
  foreach t in array array[
    'billing_access_exemptions','billing_account_preferences','billing_provider_events',
    'email_delivery_events','paid_inference_artifacts','paid_inference_policies',
    'paid_inference_requests','paris_interview_messages','paris_interview_threads',
    'provider_usage_ledger','tenant_site_orders','website_store_orders'
  ]
  loop
    execute format('create policy %I on public.%I for all to anon, authenticated using (false) with check (false)', t || '_deny_direct_client_access', t);
  end loop;
end $$;
