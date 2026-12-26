-- PARIS queue detector ledger (owner directive, Dec 26, 2026): the
-- standing detector/claimer records every pass here — detection,
-- the claim it fired, the phase work it took, and the verified
-- before/after queue counts. Ledger only; no notifications.
create table if not exists public.paris_queue_detector_events (
  id uuid primary key default gen_random_uuid(),
  detected_at timestamptz not null default now(),
  queued_count integer not null,
  oldest_queued_at timestamptz,
  last_tick_at timestamptz,
  tick_age_seconds integer,
  action text not null,
  result jsonb not null default '{}'::jsonb
);
alter table public.paris_queue_detector_events enable row level security;
revoke all on table public.paris_queue_detector_events from public, anon, authenticated;
grant select, insert, update on table public.paris_queue_detector_events to service_role;
