-- 20260927050634_ultimate_release_versions: record of the migration applied to production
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


create table if not exists public.ultimate_release_versions(
 id uuid primary key default gen_random_uuid(),
 build_id uuid not null references public.ultimate_course_builds(id) on delete restrict,
 course_id uuid not null references public.courses(id) on delete restrict,
 version integer not null,
 package jsonb not null,
 status text not null default 'released' check(status in('released','superseded','rolled_back')),
 released_by uuid references auth.users(id) on delete set null,
 released_at timestamptz not null default now(),
 rolled_back_from uuid references public.ultimate_release_versions(id) on delete set null,
 unique(course_id,version)
);
create index if not exists ultimate_release_versions_course_idx on public.ultimate_release_versions(course_id,version desc);
alter table public.ultimate_release_versions enable row level security;
revoke all on public.ultimate_release_versions from anon,authenticated;
grant all on public.ultimate_release_versions to service_role;
