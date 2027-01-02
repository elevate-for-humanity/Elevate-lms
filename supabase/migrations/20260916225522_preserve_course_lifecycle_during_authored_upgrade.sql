-- 20260916225522_preserve_course_lifecycle_during_authored_upgrade: record of the migration applied to production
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

-- Keep authored-content upgrades separate from media/build completion.
-- Existing course lifecycle, publication, review, learner progress, and video ownership are preserved.

create or replace function public.apply_authored_course_experience_upgrade(
  p_course_id uuid,
  p_lessons jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_expected integer;
  v_updated integer := 0;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required';
  end if;
  if p_course_id is null or jsonb_typeof(p_lessons) is distinct from 'array' then
    raise exception 'course id and lesson array are required';
  end if;

  -- Serialize upgrades with publish/repair work for this exact course. The
  -- transaction stays short because all content compilation happens before
  -- this RPC is called.
  perform 1 from public.courses where id = p_course_id for update;
  if not found then raise exception 'course not found'; end if;

  v_expected := jsonb_array_length(p_lessons);
  if v_expected = 0 then raise exception 'lesson array cannot be empty'; end if;
  if (select count(*) from public.course_lessons where course_id = p_course_id) <> v_expected then
    raise exception 'atomic upgrade lesson count does not match persisted course';
  end if;

  for v_item in select value from jsonb_array_elements(p_lessons)
  loop
    update public.course_lessons
    set content = v_item->'content',
        content_json = v_item->'content_json',
        rendered_html = v_item->>'rendered_html',
        learning_objectives = v_item->'learning_objectives',
        quiz_questions = v_item->'quiz_questions',
        key_terms = v_item->'key_terms',
        activities = v_item->'activities',
        resources = v_item->'resources',
        video_config = v_item->'video_config',
        script_text = v_item->>'script_text',
        script = v_item->>'script',
        bullet_points = v_item->'bullet_points',
        scene_data = v_item->'scene_data',
        generation_status = case when approved then 'approved' else 'generated' end,
        last_generated_at = now(),
        updated_at = now()
    where id = (v_item->>'id')::uuid
      and course_id = p_course_id;
    if not found then raise exception 'lesson % does not belong to course', v_item->>'id'; end if;
    v_updated := v_updated + 1;
  end loop;

  -- This RPC repairs lesson content only. Media completion is owned by the
  -- unified Course Builder finalizer after every required media package passes.
  update public.courses
  set total_lessons = v_updated,
      updated_at = now()
  where id = p_course_id;

  insert into public.course_audit_log(course_id, actor_id, action, metadata)
  values (
    p_course_id,
    auth.uid(),
    'updated',
    jsonb_build_object(
      'operation', 'authored_course_experience_upgrade',
      'lessons', v_updated,
      'contract', 'universal-interactive-v1',
      'lifecycle_preserved', true
    )
  );

  return jsonb_build_object('success', true, 'course_id', p_course_id, 'lessons_updated', v_updated);
end;
$$;

revoke all on function public.apply_authored_course_experience_upgrade(uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.apply_authored_course_experience_upgrade(uuid, jsonb)
  to service_role;
