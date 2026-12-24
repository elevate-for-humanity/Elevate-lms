-- PARIS machinery-gap ledger (owner self-healing doctrine, Dec 24, 2026).
--
-- Elizabeth's words: "If we're hitting walls and we don't have the
-- machinery, then PARIS needs to automatically build out the machinery
-- that stops the wall. That's called self-healing."
--
-- Tonight's walls were all the same species wearing different clothes:
-- a worker or planner hit a refusal whose class was "the machinery for
-- this is missing, unwired, or rejects this shape" — and the refusal
-- only failed the work item in front of it, so one wall stopping 52
-- repairs read as 52 separate mysteries. This table is the loop's
-- ledger: ONE row per wall (fingerprint = wall class + refusing
-- component + gate), with every blocked work item recorded as a
-- dependent of that wall. The gap becomes a first-class build item in
-- the PARIS repair queue (build_repair_id), lands through the same
-- no-PR regime as every repair, and closes ONLY when the re-test shows
-- the originally blocked work actually moved.
--
-- Safety rails baked into the design (enforced in
-- lib/ai/paris/machinery-gaps.ts, recorded here so the schema carries
-- the intent):
--   - The loop never grants itself new external authority. A wall
--     whose fix needs authority beyond what the platform already holds
--     is status 'setup_item': surfaced ONCE as a named setup item,
--     never a build item, never a silent retry.
--   - The loop never fabricates evidence to get past a wall. A gap
--     closes on the re-test's read of the dependents' real state —
--     there is no write path that marks dependents moved.
--
-- Service-role only, like paris_code_repairs: the loop module is the
-- sole writer, and no client role reads or writes the ledger directly.
create table if not exists public.paris_machinery_gaps (
  id uuid primary key default gen_random_uuid(),
  fingerprint text not null unique,
  wall_class text not null check (wall_class in (
    'planner_gate_rejection',
    'undispatched_run_type',
    'provision_authority_missing',
    'record_path_unwritten',
    'contract_mismatch',
    'permission_beyond_held_authority'
  )),
  refusing_component text not null,
  gate_or_reason text not null,
  evidence jsonb not null default '{}'::jsonb,
  blocked_work jsonb not null default '[]'::jsonb,
  blocked_count integer not null default 0 check (blocked_count >= 0),
  status text not null default 'detected' check (status in (
    'detected',
    'build_queued',
    'building',
    'landed',
    'verifying',
    'closed',
    'setup_item'
  )),
  build_repair_id uuid references public.paris_code_repairs(id),
  build_repair_fingerprint text,
  landed_release_sha text,
  retest jsonb,
  setup_item jsonb,
  detection_count integer not null default 1 check (detection_count >= 1),
  first_detected_at timestamptz not null default now(),
  last_detected_at timestamptz not null default now(),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.paris_machinery_gaps enable row level security;
revoke all on public.paris_machinery_gaps from anon, authenticated;
grant all on public.paris_machinery_gaps to service_role;
create index if not exists paris_machinery_gaps_open
  on public.paris_machinery_gaps(status, wall_class)
  where status not in ('closed');
create index if not exists paris_machinery_gaps_build_repair
  on public.paris_machinery_gaps(build_repair_id)
  where build_repair_id is not null;
