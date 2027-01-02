-- 20260806182959_consolidate_course_authoring: record of the migration applied to production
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

-- Preserve the canonical courses/course_modules/course_lessons records while
-- removing broad draft visibility and enabling tenant-owner authoring.

drop policy if exists courses_org_read on public.courses;
drop policy if exists auth_read_course_modules on public.course_modules;
drop policy if exists "Authenticated users can read course modules" on public.course_modules;
drop policy if exists public_view on public.course_modules;
drop policy if exists authenticated_read on public.course_lessons;

create policy courses_organization_authors
on public.courses for all to authenticated
using (
  exists (
    select 1 from public.organization_users ou
    where ou.organization_id = courses.org_id
      and ou.user_id = (select auth.uid())
      and ou.status = 'active'
      and ou.role in ('org_owner', 'org_admin')
  )
)
with check (
  exists (
    select 1 from public.organization_users ou
    where ou.organization_id = courses.org_id
      and ou.user_id = (select auth.uid())
      and ou.status = 'active'
      and ou.role in ('org_owner', 'org_admin')
  )
);

create policy course_modules_organization_authors
on public.course_modules for all to authenticated
using (
  exists (
    select 1 from public.organization_users ou
    where ou.organization_id = course_modules.org_id
      and ou.user_id = (select auth.uid())
      and ou.status = 'active'
      and ou.role in ('org_owner', 'org_admin')
  )
)
with check (
  exists (
    select 1 from public.organization_users ou
    where ou.organization_id = course_modules.org_id
      and ou.user_id = (select auth.uid())
      and ou.status = 'active'
      and ou.role in ('org_owner', 'org_admin')
  )
);

create policy course_lessons_organization_authors
on public.course_lessons for all to authenticated
using (
  exists (
    select 1 from public.organization_users ou
    where ou.organization_id = course_lessons.org_id
      and ou.user_id = (select auth.uid())
      and ou.status = 'active'
      and ou.role in ('org_owner', 'org_admin')
  )
)
with check (
  exists (
    select 1 from public.organization_users ou
    where ou.organization_id = course_lessons.org_id
      and ou.user_id = (select auth.uid())
      and ou.status = 'active'
      and ou.role in ('org_owner', 'org_admin')
  )
);

create or replace function public.create_organization_course(
  p_title text,
  p_description text default null
)
returns public.courses
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_org_id uuid;
  v_course public.courses;
  v_slug text;
begin
  if v_user_id is null then raise exception 'Authentication required'; end if;
  if length(trim(coalesce(p_title, ''))) < 2 or length(p_title) > 160 then
    raise exception 'Course title must be between 2 and 160 characters';
  end if;

  select ou.organization_id into v_org_id
  from public.organization_users ou
  where ou.user_id = v_user_id
    and ou.status = 'active'
    and ou.role in ('org_owner', 'org_admin')
  order by ou.created_at
  limit 1;

  if v_org_id is null then raise exception 'Organization author access required'; end if;

  v_slug := trim(both '-' from regexp_replace(lower(trim(p_title)), '[^a-z0-9]+', '-', 'g'))
    || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);

  insert into public.courses (
    slug, title, short_description, description, status, is_active,
    generation_status, org_id, submitted_by
  ) values (
    v_slug, trim(p_title), left(trim(coalesce(p_description, '')), 240),
    nullif(trim(coalesce(p_description, '')), ''), 'draft', true,
    'draft', v_org_id, v_user_id
  ) returning * into v_course;

  insert into public.course_modules (
    course_id, title, description, order_index, slug,
    is_published, is_draft, org_id
  ) values (
    v_course.id, 'Module 1', 'Start adding lessons to this module.', 0,
    'module-1', false, true, v_org_id
  );

  return v_course;
end;
$$;

revoke all on function public.create_organization_course(text, text) from public, anon;
grant execute on function public.create_organization_course(text, text) to authenticated;

comment on function public.create_organization_course(text, text) is
  'Atomically creates a tenant-scoped draft course and its first module for an organization owner/admin.';
