-- Append-only per-repair event log for the governed PARIS team
-- workflow (owner ruling, Dec 27, 2026: PARIS, Ellie, Lizzy and Zora
-- work as ONE governed team — one intake queue, one repair ID, one
-- coordinator, shared status and logs, exclusive write leases, a test
-- gate, and one deployment authority per repair).
--
-- Until this migration, a repair's only history was the attempt_history
-- JSONB array on the paris_code_repairs row itself — append-by-
-- convention inside functions, rewritten under the execution guard,
-- and with no rows at all for lane verdicts, test-gate results, or
-- deployment claims. This table is the one event log every governed
-- transition appends to, keyed by the repair's one ID:
--
--   intake · claim · lane-assignment · lane-verdict · lease-granted ·
--   lease-released · test-gate-result · deploy-claimed ·
--   deploy-refused · role-refused
--
-- The per-repair deployment identity lives here too: the first
-- 'deploy-claimed' event for a repair ID is its one deployment claim
-- (the governance layer in lib/ai/runtime/repair-governance.ts refuses
-- a second claim, and refuses any claim without a passing
-- 'test-gate-result' event first). This layer sits UNDER the existing
-- per-SHA release claim (scripts/gcp/claim-approved-release.mjs),
-- which remains the release-level authority and is not changed.
--
-- Posture mirrors public.paris_execution_runs (migration
-- 20261213112000): row level security on, all privileges revoked from
-- every client role. Appends and reads happen only through the two
-- security-definer functions below, executable by service_role alone.
-- Append-only is enforced, not conventional: an UPDATE or DELETE on
-- the table raises PARIS_REPAIR_EVENT_APPEND_ONLY.

create table public.paris_repair_events (
  id bigint generated always as identity primary key,
  repair_id uuid not null,
  actor text not null,
  role text not null,
  event text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp()
);

create index paris_repair_events_repair_created_idx
  on public.paris_repair_events (repair_id, created_at, id);

alter table public.paris_repair_events enable row level security;
revoke all on public.paris_repair_events from public, anon, authenticated, service_role;

create function public.guard_paris_repair_event_append_only() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  raise exception 'PARIS_REPAIR_EVENT_APPEND_ONLY';
end $$;
revoke all on function public.guard_paris_repair_event_append_only() from public, anon, authenticated, service_role;

create trigger paris_repair_events_append_only
  before update or delete on public.paris_repair_events
  for each row execute function public.guard_paris_repair_event_append_only();

create function public.record_paris_repair_event(
  p_repair_id uuid,
  p_actor text,
  p_role text,
  p_event text,
  p_payload jsonb default '{}'::jsonb
) returns table (id bigint, created_at timestamptz)
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if p_repair_id is null or coalesce(p_actor, '') = '' or coalesce(p_role, '') = '' or coalesce(p_event, '') = '' then
    raise exception 'PARIS_REPAIR_EVENT_FIELDS_REQUIRED';
  end if;
  return query
  insert into public.paris_repair_events (repair_id, actor, role, event, payload)
  values (p_repair_id, p_actor, p_role, p_event, coalesce(p_payload, '{}'::jsonb))
  returning paris_repair_events.id, paris_repair_events.created_at;
end $$;
revoke all on function public.record_paris_repair_event(uuid, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.record_paris_repair_event(uuid, text, text, text, jsonb) to service_role;

create function public.read_paris_repair_events(
  p_repair_id uuid,
  p_limit integer default 500
) returns table (id bigint, repair_id uuid, actor text, role text, event text, payload jsonb, created_at timestamptz)
language sql security definer set search_path = pg_catalog, public as $$
  select e.id, e.repair_id, e.actor, e.role, e.event, e.payload, e.created_at
  from public.paris_repair_events e
  where e.repair_id = p_repair_id
  order by e.created_at asc, e.id asc
  limit greatest(coalesce(p_limit, 500), 1);
$$;
revoke all on function public.read_paris_repair_events(uuid, integer) from public, anon, authenticated;
grant execute on function public.read_paris_repair_events(uuid, integer) to service_role;
