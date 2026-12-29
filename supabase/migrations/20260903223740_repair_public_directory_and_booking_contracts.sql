-- 20260903223740_repair_public_directory_and_booking_contracts: record of the migration applied to production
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

grant usage on schema directory_private to service_role;
grant execute on function directory_private.list_public_host_shops() to service_role;
alter table public.appointment_types add column if not exists name text;
update public.appointment_types set name = description where nullif(btrim(coalesce(name, '')), '') is null and nullif(btrim(coalesce(description, '')), '') is not null;
comment on column public.appointment_types.name is 'Human-readable appointment type label used by public booking surfaces.';
