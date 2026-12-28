-- PARIS in-process execution runs (owner order, Dec 26, 2026: "take the
-- fresh worker out and make PARIS be the worker"). A repair the tick
-- claims for in-process execution gets a platform-issued run identity
-- recorded here, instead of a GitHub Actions workflow run. Run ids come
-- from a sequence starting at 9,000,000,000,000 — far above any GitHub
-- run id and below the JS safe-integer ceiling — so an in-process run id
-- can never collide with, or be mistaken for, a GitHub run id. The row
-- is the run's durable record: prepare/publish verify the repair's run
-- against it exactly as they verify a GitHub run against the Actions
-- API. Execution state lives on the repair row and the phase-job queue,
-- as designed; this table is only the run identity's issuer and ledger.
create sequence if not exists public.paris_inprocess_run_seq
  start with 9000000000000 increment by 1;
create table if not exists public.paris_inprocess_runs (
  run_id bigint primary key default nextval('public.paris_inprocess_run_seq'),
  repair_id uuid not null references public.paris_code_repairs(id) on delete cascade,
  status text not null default 'in_progress' check (status in ('in_progress','completed','failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists paris_inprocess_runs_repair
  on public.paris_inprocess_runs(repair_id, created_at desc);
create index if not exists paris_inprocess_runs_active
  on public.paris_inprocess_runs(status, created_at desc);
alter table public.paris_inprocess_runs enable row level security;
revoke all on public.paris_inprocess_runs from public, anon, authenticated;
grant all on public.paris_inprocess_runs to service_role;
grant usage, select on sequence public.paris_inprocess_run_seq to service_role;
