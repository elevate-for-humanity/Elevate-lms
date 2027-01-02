-- Execution controls — the named emergency stop (Dec 29, 2026).
--
-- Kojiro handoff gate G5 / scenario K18, adopted: the platform's
-- governance design asserted owner kill switches at global / lane
-- level, but no control existed in production and none had ever
-- been tested. This migration creates the control surface as a
-- TABLE (owner law, Dec 29, 2026: state lives in a table, not a
-- dictionary, not a function): one row per scope, read by the
-- execution paths themselves (lib/platform/execution-stop.ts).
--
-- Scopes:
--   'global'  — stops every execution path that consults the table.
--   'invicta' — stops Invicta customer job admission (the job gate)
--               and the studio-step drain (no new step starts).
--   'paris'   — reserved for the PARIS repair claim path; the row
--               exists from day one so the receipt lane wires its
--               claim seam to a live control, not a future table.
--
-- A stop is a PAUSE, never a failure: queued work stays queued,
-- in-flight work finishes its current bounded operation, no new
-- execution starts while a scope is stopped, and releasing the
-- stop resumes execution on the next pass. Nothing is deleted,
-- settled, or refunded by the stop itself.
--
-- Access mirrors invicta_general_job_files (20261229200000): RLS
-- on, no policies, service_role only. The owner reaches the stop
-- through the Admin surface (apps/admin: /api/admin/execution-stop
-- behind apiRequireAdmin, panel on the Invicta oversight page).

create table if not exists public.execution_controls (
  scope text primary key,
  stopped boolean not null default false,
  reason text,
  updated_by text,
  updated_at timestamptz not null default now(),
  constraint execution_controls_scope_shape
    check (scope in ('global', 'invicta', 'paris'))
);

alter table public.execution_controls enable row level security;
revoke all on public.execution_controls from public, anon, authenticated;
grant select, insert, update on public.execution_controls to service_role;

insert into public.execution_controls (scope, stopped)
values ('global', false), ('invicta', false), ('paris', false)
on conflict (scope) do nothing;
