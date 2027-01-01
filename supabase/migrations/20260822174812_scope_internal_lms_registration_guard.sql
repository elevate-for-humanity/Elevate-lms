-- 20260822174812_scope_internal_lms_registration_guard: record of the migration applied to production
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

create or replace function public.enforce_lms_program_registration()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.delivery_model = 'internal_lms'
     and coalesce(new.is_apprenticeship, false) then
    if not exists (
      select 1
      from public.apprenticeship_programs
      where slug = new.slug
    ) then
      raise exception
        'LMS_PROGRAM_NOT_REGISTERED: apprenticeship program slug % must exist in apprenticeship_programs before delivery_model can be set to internal_lms.',
        new.slug;
    end if;
  end if;

  return new;
end;
$$;
