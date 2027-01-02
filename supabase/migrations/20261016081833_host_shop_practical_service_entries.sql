-- 20261016081833_host_shop_practical_service_entries: record of the migration applied to production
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

create table if not exists public.host_shop_practical_service_entries (
 id uuid primary key default gen_random_uuid(),
 enrollment_id uuid not null references public.program_enrollments(id),
 placement_id uuid not null references public.apprentice_placements(id),
 shop_id uuid not null,
 student_id uuid not null,
 competency_id text not null,
 service_name text not null,
 performed_on date not null,
 subject_type text not null check (subject_type in ('patron','mannequin','student')),
 mentor_user_id uuid not null,
 mentor_notes text,
 verified_at timestamptz not null default now(),
 created_at timestamptz not null default now(),
 voided_at timestamptz,
 void_reason text
);
create index if not exists idx_host_practical_enrollment on public.host_shop_practical_service_entries(enrollment_id,performed_on);
alter table public.host_shop_practical_service_entries enable row level security;
-- Read/write through authenticated, role-scoped server routes only.
revoke all on public.host_shop_practical_service_entries from anon, authenticated;
