-- 20260825071559_consolidate_cosmetology_canonical_course: record of the migration applied to production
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
declare
  v_old uuid := 'b427be5e-c85b-4b41-91d6-4288aec8c975';
  v_canonical uuid := '9ca9fb50-7119-46ea-ab81-9b0193c29c31';
  v_lesson_count bigint;
begin
  if not exists (select 1 from public.courses where id=v_old and slug='cosmetology-apprenticeship') then
    raise exception 'Expected obsolete Cosmetology course was not found';
  end if;
  if not exists (select 1 from public.courses where id=v_canonical and slug='cosmetology-apprenticeship-course') then
    raise exception 'Expected canonical Cosmetology course was not found';
  end if;

  select count(*) into v_lesson_count from public.course_lessons where course_id=v_old;
  v_lesson_count := v_lesson_count + (select count(*) from public.lessons where course_id_uuid=v_old);
  if v_lesson_count <> 0 then
    raise exception 'Obsolete course unexpectedly contains % lessons; aborting', v_lesson_count;
  end if;

  update public.program_enrollments set course_id=v_canonical, updated_at=now() where course_id=v_old;
  update public.program_course_map set course_id=v_canonical, updated_at=now() where course_id=v_old;

  delete from public.courses where id=v_old;
  update public.courses
    set slug='cosmetology-apprenticeship', updated_at=now()
    where id=v_canonical;
end $$;
