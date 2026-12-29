-- 20260830060140_connect_published_cosmetology_to_apprentice_dashboard: record of the migration applied to production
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

create or replace function public.sync_published_cosmetology_to_apprentice_dashboard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
  if new.slug is distinct from 'cosmetology-apprenticeship'
     or new.program_id is null
     or new.is_active is distinct from true
     or new.status is distinct from 'published' then
    return new;
  end if;

  update public.program_enrollments pe
  set course_id = new.id,
      updated_at = now()
  where pe.program_id = new.program_id
    and pe.user_id is not null
    and coalesce(pe.enrollment_state, pe.status) = 'active'
    and pe.course_id is distinct from new.id;

  return new;
end;
$function$;

drop trigger if exists trg_sync_published_cosmetology_dashboard on public.courses;
create trigger trg_sync_published_cosmetology_dashboard
after insert or update of program_id, slug, status, is_active on public.courses
for each row execute function public.sync_published_cosmetology_to_apprentice_dashboard();

update public.program_enrollments pe
set course_id = c.id,
    updated_at = now()
from public.courses c
where c.program_id = pe.program_id
  and c.slug = 'cosmetology-apprenticeship'
  and c.status = 'published'
  and c.is_active = true
  and pe.user_id is not null
  and coalesce(pe.enrollment_state, pe.status) = 'active'
  and pe.course_id is distinct from c.id;
