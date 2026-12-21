-- AI lanes shell build (2026-12-12): indexes for the 5-minute lane
-- drain (ELLIE/LIZZY/ZORA ai_tasks) and the job_queue consumer.
-- Additive only; execution_token already exists (20261204113000).
create index if not exists ai_tasks_lane_drain_idx
  on public.ai_tasks (agent_type, status, created_at)
  where status in ('queued', 'planning');
create index if not exists job_queue_consumer_idx
  on public.job_queue (type, status, run_after)
  where status in ('pending', 'processing');
