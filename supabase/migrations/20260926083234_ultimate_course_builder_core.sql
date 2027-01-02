-- 20260926083234_ultimate_course_builder_core: record of the migration applied to production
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

create table if not exists public.ultimate_course_builds(id uuid primary key default gen_random_uuid(),course_id uuid not null,profile jsonb not null,status text not null default 'running',current_step text,findings jsonb not null default '[]'::jsonb,created_at timestamptz not null default now(),updated_at timestamptz not null default now()); create table if not exists public.ultimate_lesson_builds(id uuid primary key default gen_random_uuid(),build_id uuid not null references public.ultimate_course_builds(id) on delete cascade,lesson_key text not null,competency_id text not null,status text not null default 'running',artifacts jsonb not null default '{}'::jsonb,findings jsonb not null default '[]'::jsonb,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),unique(build_id,lesson_key)); create table if not exists public.ultimate_lesson_steps(id uuid primary key default gen_random_uuid(),lesson_build_id uuid not null references public.ultimate_lesson_builds(id) on delete cascade,step text not null,state text not null default 'pending',artifacts jsonb not null default '{}'::jsonb,findings jsonb not null default '[]'::jsonb,started_at timestamptz,completed_at timestamptz,unique(lesson_build_id,step)); create table if not exists public.ultimate_requirement_traceability(id uuid primary key default gen_random_uuid(),build_id uuid not null references public.ultimate_course_builds(id) on delete cascade,requirement_id text not null,competency_id text not null,objective_id text not null,instruction_id text,demonstration_id text,guided_practice_id text,independent_practice_id text,assessment_ids jsonb not null default '[]'::jsonb,mastery_rule_id text,unique(build_id,requirement_id,objective_id)); create index if not exists ultimate_lesson_builds_build_idx on public.ultimate_lesson_builds(build_id); create index if not exists ultimate_lesson_steps_lesson_idx on public.ultimate_lesson_steps(lesson_build_id); create index if not exists ultimate_traceability_build_idx on public.ultimate_requirement_traceability(build_id); alter table public.ultimate_course_builds enable row level security; alter table public.ultimate_lesson_builds enable row level security; alter table public.ultimate_lesson_steps enable row level security; alter table public.ultimate_requirement_traceability enable row level security;
