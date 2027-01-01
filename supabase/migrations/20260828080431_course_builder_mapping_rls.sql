-- 20260828080431_course_builder_mapping_rls: record of the migration applied to production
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

-- Close pre-existing Course Builder RLS gaps on canonical curriculum mapping tables.
do $$
declare table_name text;
begin
  foreach table_name in array array['course_accreditation_metadata','course_objectives','lesson_competency_map','lesson_objectives','module_competencies','module_objectives']
  loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('drop policy if exists %I on public.%I', table_name || '_staff_manage', table_name);
    execute format('create policy %I on public.%I for all to authenticated using ((select public.is_staff())) with check ((select public.is_staff()))', table_name || '_staff_manage', table_name);
  end loop;
end $$;
drop policy if exists course_accreditation_metadata_learner_read on public.course_accreditation_metadata;
create policy course_accreditation_metadata_learner_read on public.course_accreditation_metadata for select to authenticated using (exists (select 1 from public.course_lessons l where l.course_id=course_accreditation_metadata.course_id and private.can_access_course_lesson(course_accreditation_metadata.course_id,l.id)));
drop policy if exists course_objectives_learner_read on public.course_objectives;
create policy course_objectives_learner_read on public.course_objectives for select to authenticated using (exists (select 1 from public.course_lessons l where l.course_id=course_objectives.course_id and private.can_access_course_lesson(course_objectives.course_id,l.id)));
drop policy if exists lesson_competency_map_learner_read on public.lesson_competency_map;
create policy lesson_competency_map_learner_read on public.lesson_competency_map for select to authenticated using (exists (select 1 from public.course_lessons l where l.id=lesson_competency_map.lesson_id and private.can_access_course_lesson(l.course_id,l.id)));
drop policy if exists lesson_objectives_learner_read on public.lesson_objectives;
create policy lesson_objectives_learner_read on public.lesson_objectives for select to authenticated using (exists (select 1 from public.course_lessons l where l.id=lesson_objectives.lesson_id and private.can_access_course_lesson(l.course_id,l.id)));
drop policy if exists module_competencies_learner_read on public.module_competencies;
create policy module_competencies_learner_read on public.module_competencies for select to authenticated using (exists (select 1 from public.course_modules m join public.course_lessons l on l.module_id=m.id and l.course_id=m.course_id where m.id=module_competencies.module_id and private.can_access_course_lesson(m.course_id,l.id)));
drop policy if exists module_objectives_learner_read on public.module_objectives;
create policy module_objectives_learner_read on public.module_objectives for select to authenticated using (exists (select 1 from public.course_modules m join public.course_lessons l on l.module_id=m.id and l.course_id=m.course_id where m.id=module_objectives.module_id and private.can_access_course_lesson(m.course_id,l.id)));
