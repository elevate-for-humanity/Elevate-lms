-- 20260906024529_lesson_notebook_contract_repair: record of the migration applied to production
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

-- Make lesson notes a durable, learner-owned notebook record.

alter table public.lesson_notes
  alter column position_seconds type integer
    using case when position_seconds ~ '^[0-9]+$' then position_seconds::integer else null end,
  alter column user_id set not null,
  alter column lesson_id set not null;

alter table public.lesson_notes
  drop constraint if exists lesson_notes_user_id_fkey,
  drop constraint if exists lesson_notes_lesson_id_fkey;
alter table public.lesson_notes
  add constraint lesson_notes_user_id_fkey
    foreign key (user_id) references auth.users(id) on delete cascade;

-- public.lessons is a compatibility view across course lesson stores, so a
-- physical foreign key is intentionally not possible. Access is validated by
-- assertLessonAccess before every API read or write.

create index if not exists lesson_notes_user_lesson_created_idx
  on public.lesson_notes(user_id, lesson_id, created_at desc);
create index if not exists lesson_notes_body_search_idx
  on public.lesson_notes using gin(to_tsvector('english', coalesce(body, '')));

create policy lesson_notes_owner_select
  on public.lesson_notes for select to authenticated
  using ((select auth.uid()) = user_id);
create policy lesson_notes_owner_insert
  on public.lesson_notes for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy lesson_notes_owner_update
  on public.lesson_notes for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy lesson_notes_owner_delete
  on public.lesson_notes for delete to authenticated
  using ((select auth.uid()) = user_id);
