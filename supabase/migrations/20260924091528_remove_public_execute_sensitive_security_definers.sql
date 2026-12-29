-- 20260924091528_remove_public_execute_sensitive_security_definers: record of the migration applied to production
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

revoke execute on function public.enforce_program_holder_contact_before_payout() from public;
revoke execute on function public.initialize_apprentice_clock_entry() from public;
revoke execute on function public.mark_program_holder_contact_verified() from public;
revoke execute on function public.program_holder_contact_verified(uuid, uuid) from public;
revoke execute on function public.raise_program_holder_uncontacted_alerts() from public;
grant execute on function public.enforce_program_holder_contact_before_payout() to service_role;
grant execute on function public.initialize_apprentice_clock_entry() to service_role;
grant execute on function public.mark_program_holder_contact_verified() to service_role;
grant execute on function public.program_holder_contact_verified(uuid, uuid) to service_role;
grant execute on function public.raise_program_holder_uncontacted_alerts() to service_role;
