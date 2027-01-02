-- 20260915095848_first_class_learning_objects: record of the migration applied to production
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

create table if not exists public.lesson_learning_objects (
  lesson_id uuid not null references public.course_lessons(id) on delete cascade,
  course_id uuid not null,
  object_id text not null,
  type text not null,
  title text not null,
  order_index integer not null check (order_index >= 0),
  required boolean not null default true,
  completion text not null check (completion in ('view','score','submission','media','conditional')),
  source text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (lesson_id, object_id),
  unique (lesson_id, order_index)
);

alter table public.lesson_learning_objects enable row level security;

create policy "Enrolled learners can read lesson learning objects"
on public.lesson_learning_objects for select to authenticated
using (
  exists (
    select 1 from public.course_enrollments e
    where e.course_id = lesson_learning_objects.course_id and e.student_id = (select auth.uid())
  )
);

create policy "Service role manages lesson learning objects"
on public.lesson_learning_objects for all to service_role using (true) with check (true);

create or replace function public.sync_lesson_learning_objects()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.lesson_learning_objects where lesson_id = new.id;
  insert into public.lesson_learning_objects
    (lesson_id, course_id, object_id, type, title, order_index, required, completion, source, metadata)
  select new.id, new.course_id, item->>'id', item->>'type', item->>'title',
    coalesce((item->>'order')::integer, ordinality::integer - 1),
    coalesce((item->>'required')::boolean, true), item->>'completion', item->>'source', item
  from jsonb_array_elements(coalesce(new.content_json->'learning_objects', '[]'::jsonb)) with ordinality as objects(item, ordinality)
  where item ? 'id' and item ? 'type' and item ? 'title' and item ? 'completion';
  return new;
end;
$$;

drop trigger if exists sync_lesson_learning_objects_trigger on public.course_lessons;
create trigger sync_lesson_learning_objects_trigger
after insert or update of content_json, course_id on public.course_lessons
for each row execute function public.sync_lesson_learning_objects();

update public.course_lessons set content_json = content_json
where jsonb_typeof(content_json->'learning_objects') = 'array';
