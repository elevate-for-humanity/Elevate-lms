-- 20260822134058_invalidate_course_review_on_authoring_change: record of the migration applied to production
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

create or replace function public.invalidate_course_review_from_authoring_change()
returns trigger
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_course_id uuid;
begin
  v_course_id := coalesce(new.course_id, old.course_id);
  if v_course_id is null then return coalesce(new, old); end if;
  update public.courses
  set review_status='draft', submitted_for_review_at=null, submitted_by=null, reviewed_at=null, reviewed_by=null, review_notes=null, updated_at=now()
  where id=v_course_id and coalesce(review_status,'draft') <> 'draft';
  return coalesce(new, old);
end;
$function$;

drop trigger if exists trg_course_modules_invalidate_review_insert_delete on public.course_modules;
create trigger trg_course_modules_invalidate_review_insert_delete after insert or delete on public.course_modules for each row execute function public.invalidate_course_review_from_authoring_change();
drop trigger if exists trg_course_modules_invalidate_review_update on public.course_modules;
create trigger trg_course_modules_invalidate_review_update after update of title, description, order_index, domain_key, target_hours, is_required on public.course_modules for each row execute function public.invalidate_course_review_from_authoring_change();
drop trigger if exists trg_course_lessons_invalidate_review_insert_delete on public.course_lessons;
create trigger trg_course_lessons_invalidate_review_insert_delete after insert or delete on public.course_lessons for each row execute function public.invalidate_course_review_from_authoring_change();
drop trigger if exists trg_course_lessons_invalidate_review_update on public.course_lessons;
create trigger trg_course_lessons_invalidate_review_update after update of title, lesson_type, content, content_json, rendered_html, quiz_questions, passing_score, activities, duration_minutes, video_url, video_config, learning_objectives, competency_checks, instructor_notes, practical_required, required_artifacts, unlock_rule, partner_exam_code, domain_key, hour_category, evidence_type, delivery_method, requires_instructor_signoff, instructor_requirement, minimum_seat_time_minutes, fieldwork_eligible, is_required, compliance_profile_key, script_text, script, bullet_points, scene_data on public.course_lessons for each row execute function public.invalidate_course_review_from_authoring_change();
