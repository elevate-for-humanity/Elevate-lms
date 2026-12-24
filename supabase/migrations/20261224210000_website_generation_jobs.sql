-- Durable async website-generation jobs (builder edge-timeout cure,
-- Dec 24, 2026). A full chunked generation on the owned CPU model
-- genuinely exceeds the ~285s single-request deadline chain, so the
-- ai-generate route can start a job here (202) and the jobs route
-- advances it across as many bounded requests as it needs: every
-- finished chunk is checkpointed into `chunks` the moment its turn
-- completes, and an advance resumes from those checkpoints instead of
-- re-running (or re-billing) finished passes. The commit RPC still
-- runs exactly once, when the final advance assembles the site.
create table if not exists public.website_generation_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'completed', 'failed')),
  phase text,
  request_body jsonb not null,
  context jsonb not null default '{}'::jsonb,
  chunks jsonb not null default '{}'::jsonb,
  result_website_id uuid,
  result jsonb,
  error text,
  heartbeat_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists website_generation_jobs_user_status_idx
  on public.website_generation_jobs (user_id, status, created_at desc);

-- Server-only surface: rows are read and written exclusively through
-- the admin (service-role) client after the route verifies the
-- caller's session and binds every query to that user_id. RLS stays
-- enabled with no public policies, so no anon/authenticated role can
-- reach another customer's generation job or its brief.
alter table public.website_generation_jobs enable row level security;
