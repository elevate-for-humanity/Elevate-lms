-- 20260806183054_course_builder_operations: record of the migration applied to production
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

-- Atomic tenant course-builder operations. These functions resolve ownership
-- from auth.uid() and never accept a caller-supplied organization or user ID.

create or replace function public.add_organization_course_lesson(
  p_course_id uuid,
  p_title text,
  p_content text
)
returns public.course_lessons
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_org_id uuid;
  v_module_id uuid;
  v_order integer;
  v_lesson public.course_lessons;
begin
  if v_user_id is null then raise exception 'Authentication required'; end if;
  if length(trim(coalesce(p_title, ''))) < 2 or length(p_title) > 160 then
    raise exception 'Lesson title must be between 2 and 160 characters';
  end if;
  if length(trim(coalesce(p_content, ''))) < 2 then
    raise exception 'Lesson content is required';
  end if;

  select c.org_id into v_org_id
  from public.courses c
  join public.organization_users ou on ou.organization_id = c.org_id
  where c.id = p_course_id
    and ou.user_id = v_user_id
    and ou.status = 'active'
    and ou.role in ('org_owner', 'org_admin');

  if v_org_id is null then raise exception 'Course author access required'; end if;

  select cm.id into v_module_id
  from public.course_modules cm
  where cm.course_id = p_course_id
  order by cm.order_index
  limit 1;

  if v_module_id is null then raise exception 'Course module not found'; end if;

  select coalesce(max(cl.order_index), -1) + 1 into v_order
  from public.course_lessons cl where cl.course_id = p_course_id;

  insert into public.course_lessons (
    course_id, module_id, slug, title, content, order_index, org_id,
    status, is_published, generation_status, approved
  ) values (
    p_course_id, v_module_id,
    'lesson-' || (v_order + 1)::text || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6),
    trim(p_title), jsonb_build_object('type', 'text', 'text', trim(p_content)),
    v_order, v_org_id, 'draft', false, 'ready', true
  ) returning * into v_lesson;

  update public.courses
  set total_lessons = (select count(*) from public.course_lessons where course_id = p_course_id),
      updated_at = now()
  where id = p_course_id;

  return v_lesson;
end;
$$;

create or replace function public.publish_organization_course(p_course_id uuid)
returns public.courses
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_course public.courses;
  v_lesson_count integer;
begin
  if v_user_id is null then raise exception 'Authentication required'; end if;

  select c.* into v_course
  from public.courses c
  join public.organization_users ou on ou.organization_id = c.org_id
  where c.id = p_course_id
    and ou.user_id = v_user_id
    and ou.status = 'active'
    and ou.role in ('org_owner', 'org_admin');

  if v_course.id is null then raise exception 'Course author access required'; end if;

  select count(*) into v_lesson_count
  from public.course_lessons where course_id = p_course_id;
  if v_lesson_count = 0 then raise exception 'Add at least one lesson before publishing'; end if;

  update public.course_modules
  set is_published = true, is_draft = false, updated_at = now()
  where course_id = p_course_id;

  update public.course_lessons
  set is_published = true, status = 'published', published_at = now(),
      published_by = v_user_id, updated_at = now()
  where course_id = p_course_id;

  update public.courses
  set status = 'published', generation_status = 'published',
      published_at = now(), published_by = v_user_id,
      total_lessons = v_lesson_count, updated_at = now()
  where id = p_course_id
  returning * into v_course;

  return v_course;
end;
$$;

revoke all on function public.add_organization_course_lesson(uuid, text, text) from public, anon;
revoke all on function public.publish_organization_course(uuid) from public, anon;
grant execute on function public.add_organization_course_lesson(uuid, text, text) to authenticated;
grant execute on function public.publish_organization_course(uuid) to authenticated;
