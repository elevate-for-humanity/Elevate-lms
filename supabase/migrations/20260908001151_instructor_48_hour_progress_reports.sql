-- 20260908001151_instructor_48_hour_progress_reports: record of the migration applied to production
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

create table if not exists public.instructor_progress_reports (
  id uuid primary key default gen_random_uuid(),
  instructor_id uuid not null references public.profiles(id),
  student_id uuid not null references public.profiles(id),
  program_enrollment_id uuid not null references public.program_enrollments(id) on delete cascade,
  program_id uuid references public.programs(id),
  report_date date not null default current_date,
  instructional_hours numeric(5,2) not null check (instructional_hours > 0 and instructional_hours <= 48),
  classroom_topics text not null check (length(trim(classroom_topics)) > 0),
  hands_on_activities text not null check (length(trim(hands_on_activities)) > 0),
  competencies_covered text[] not null default '{}',
  attendance_status text not null check (attendance_status in ('present', 'partial', 'excused_absence', 'unexcused_absence')),
  progress_status text not null check (progress_status in ('on_track', 'needs_support', 'completed')),
  ready_for_testing boolean not null default false,
  instructor_notes text,
  input_method text not null default 'manual' check (input_method in ('manual', 'voice', 'mixed')),
  created_at timestamptz not null default now()
);

create index if not exists instructor_progress_reports_student_date_idx
  on public.instructor_progress_reports(student_id, report_date desc);
create index if not exists instructor_progress_reports_instructor_date_idx
  on public.instructor_progress_reports(instructor_id, report_date desc);
create index if not exists instructor_progress_reports_enrollment_idx
  on public.instructor_progress_reports(program_enrollment_id, created_at desc);

alter table public.instructor_progress_reports enable row level security;

drop policy if exists instructor_progress_reports_read_own on public.instructor_progress_reports;
create policy instructor_progress_reports_read_own
  on public.instructor_progress_reports for select to authenticated
  using (instructor_id = auth.uid() or student_id = auth.uid());

drop policy if exists instructor_progress_reports_service_role on public.instructor_progress_reports;
create policy instructor_progress_reports_service_role
  on public.instructor_progress_reports for all to service_role
  using (true) with check (true);

comment on table public.instructor_progress_reports is
  'Append-only instructor progress forms documenting up to 48 hours of classroom and hands-on training, including testing-readiness attestation.';

create or replace function public.prevent_instructor_progress_report_mutation()
returns trigger language plpgsql as $$
begin
  raise exception 'instructor_progress_reports is append-only: % not allowed', tg_op;
end;
$$;

drop trigger if exists instructor_progress_reports_immutable_update on public.instructor_progress_reports;
create trigger instructor_progress_reports_immutable_update
  before update or delete on public.instructor_progress_reports
  for each row execute function public.prevent_instructor_progress_report_mutation();
