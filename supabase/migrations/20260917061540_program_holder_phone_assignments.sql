-- 20260917061540_program_holder_phone_assignments: record of the migration applied to production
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

alter table public.phone_numbers
  add column if not exists assigned_profile_id uuid null references public.profiles(id) on delete set null,
  add column if not exists extension text null;

create unique index if not exists phone_numbers_profile_assignment_key
  on public.phone_numbers(phone_system_id, assigned_profile_id)
  where assigned_profile_id is not null;

create unique index if not exists phone_numbers_extension_key
  on public.phone_numbers(phone_system_id, extension)
  where extension is not null;

alter table public.phone_numbers
  drop constraint if exists phone_numbers_extension_format_check;

alter table public.phone_numbers
  add constraint phone_numbers_extension_format_check
  check (extension is null or extension ~ '^[0-9]{2,6}$');

comment on column public.phone_numbers.assigned_profile_id is
  'Authenticated team member who may see and use this business line in their dashboard.';
comment on column public.phone_numbers.extension is
  'Optional 2-6 digit internal extension announced and displayed with the assigned line.';
