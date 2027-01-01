-- 20260822133456_harden_course_staging_publish_human_review: record of the migration applied to production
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

create or replace function public.publish_course_from_staging(
  p_course_id uuid,
  p_program_id uuid default null::uuid
)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_course_status text;
  v_review_status text;
  v_total integer;
  v_bad_content integer;
  v_bad_generation integer;
  v_bad_assessment integer;
  v_unapproved integer;
  v_lessons_updated integer;
  v_modules_updated integer;
begin
  select status::text, review_status::text into v_course_status, v_review_status
  from public.courses where id = p_course_id for update;
  if not found then raise exception 'Course not found: %', p_course_id; end if;
  if v_course_status <> 'draft' then raise exception 'Course status=% — only draft courses can be published', v_course_status; end if;
  if coalesce(v_review_status, '') <> 'approved' then
    raise exception 'PUBLISH_BLOCKED: course has not completed human review/approval';
  end if;
  select count(*) into v_total from public.course_lessons where course_id = p_course_id and coalesce(is_required, true) = true;
  if v_total = 0 then raise exception 'No required course lessons found for course %', p_course_id; end if;
  select count(*) into v_unapproved from public.course_lessons where course_id = p_course_id and coalesce(is_required, true) = true and coalesce(approved, false) = false;
  if v_unapproved > 0 then raise exception 'PUBLISH_BLOCKED: % required lesson(s) have not completed human review/approval', v_unapproved; end if;
  select count(*) into v_bad_content from public.course_lessons where course_id = p_course_id and coalesce(is_required, true) = true and (content is null or length(regexp_replace(coalesce(content->>'html', ''), '<[^>]+>', '', 'g')) < 200);
  if v_bad_content > 0 then raise exception 'Publication blocked: % required lesson(s) do not have complete instructional content', v_bad_content; end if;
  select count(*) into v_bad_generation from public.course_lessons where course_id = p_course_id and coalesce(is_required, true) = true and coalesce(generation_status, '') not in ('generated', 'complete', 'completed');
  if v_bad_generation > 0 then raise exception 'Publication blocked: % required lesson(s) are not in a completed generation state', v_bad_generation; end if;
  select count(*) into v_bad_assessment from public.course_lessons where course_id = p_course_id and lesson_type in ('checkpoint', 'quiz', 'exam') and (quiz_questions is null or jsonb_typeof(quiz_questions) <> 'array' or jsonb_array_length(quiz_questions) < case when lesson_type = 'exam' then 25 else 5 end or passing_score is null);
  if v_bad_assessment > 0 then raise exception 'Publication blocked: % assessment lesson(s) are incomplete', v_bad_assessment; end if;
  update public.course_lessons set is_published = true, status = 'published', published_at = coalesce(published_at, now()), updated_at = now() where course_id = p_course_id;
  get diagnostics v_lessons_updated = row_count;
  update public.course_modules set is_published = true, is_draft = false, updated_at = now() where course_id = p_course_id;
  get diagnostics v_modules_updated = row_count;
  update public.courses set status = 'published', is_active = true, published_at = coalesce(published_at, now()), generation_status = 'published', generation_progress = 100, total_lessons = v_total, updated_at = now() where id = p_course_id;
  insert into public.course_audit_log(course_id, actor_id, action, metadata) values (p_course_id, auth.uid(), 'published', jsonb_build_object('lessons_published', v_lessons_updated, 'modules_published', v_modules_updated, 'completeness_gate', 'passed', 'human_review_gate', 'passed'));
  return jsonb_build_object('lessons_published', v_lessons_updated, 'modules_published', v_modules_updated, 'curriculum_lessons_inserted', 0, 'curriculum_lessons_skipped', 0, 'completeness_gate', 'passed', 'human_review_gate', 'passed');
end;
$function$;
