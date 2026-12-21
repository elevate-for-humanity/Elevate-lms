-- Builder-queue root fix (2026-12-18): `pending` is the ai_tasks
-- DEFAULT status (20240615000003_create_ai_tasks) and an explicit
-- insert status for several producers, but no claimer ever included
-- it — the lane engines (lib/ai/lizzy/engine.ts) and the unified
-- drain (lib/ai/unified/executors.ts) claimed only queued/planning,
-- stranding 71 production rows (58 at attempts=0). The claimers now
-- include `pending`; widen the lane-drain partial index to match so
-- the every-5-minutes drain stays indexed for the rows it now claims.
-- Blocked and awaiting-approval rows are not in this index and are
-- never claimed.
drop index if exists public.ai_tasks_lane_drain_idx;
create index ai_tasks_lane_drain_idx
  on public.ai_tasks (agent_type, status, created_at)
  where status in ('pending', 'queued', 'planning');
