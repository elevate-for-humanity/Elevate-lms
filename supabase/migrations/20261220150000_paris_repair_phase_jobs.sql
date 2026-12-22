-- Durable PARIS repair-phase queue. The Admin entry route only enqueues;
-- a leased worker advances one AI turn at a time and resumes from the
-- repair checkpoint after a gateway timeout or worker loss.
create table if not exists public.paris_repair_phase_jobs (
  id uuid primary key default gen_random_uuid(),
  repair_id uuid not null references public.paris_code_repairs(id) on delete cascade,
  phase text not null check (phase in ('prepare','publish')),
  run_id bigint,
  idempotency_key text not null unique,
  status text not null default 'queued' check (status in ('queued','leased','completed','failed','dead_letter')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  max_attempts integer not null default 5 check (max_attempts between 1 and 20),
  lease_count integer not null default 0 check (lease_count >= 0),
  lease_owner text,
  lease_expires_at timestamptz,
  heartbeat_at timestamptz,
  checkpoint jsonb,
  result jsonb,
  last_error text,
  error_code text,
  dead_lettered_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists paris_repair_phase_jobs_queue
  on public.paris_repair_phase_jobs(status, created_at);
create index if not exists paris_repair_phase_jobs_repair
  on public.paris_repair_phase_jobs(repair_id, phase, run_id);
alter table public.paris_repair_phase_jobs enable row level security;
revoke all on public.paris_repair_phase_jobs from public, anon, authenticated;
grant all on public.paris_repair_phase_jobs to service_role;

-- Claim one queued job atomically. Stale leases are reclaimed (or dead-lettered
-- when the attempt budget is exhausted) before the next queued job is selected.
create or replace function public.claim_paris_repair_phase_job(
  p_worker_id text,
  p_now timestamptz default now(),
  p_lease_ms integer default 300000,
  p_repair_id uuid default null
) returns setof public.paris_repair_phase_jobs
language plpgsql
security definer
set search_path=''
as $$
declare
  v_job public.paris_repair_phase_jobs%rowtype;
begin
  if p_worker_id is null or length(trim(p_worker_id)) = 0 then
    raise exception 'REPAIR_PHASE_WORKER_REQUIRED';
  end if;
  if p_lease_ms is null or p_lease_ms < 1000 or p_lease_ms > 3600000 then
    raise exception 'REPAIR_PHASE_LEASE_INVALID';
  end if;

  update public.paris_repair_phase_jobs
    set status='dead_letter', dead_lettered_at=p_now, attempt_count=attempt_count+1,
        lease_owner=null, lease_expires_at=null,
        last_error=coalesce(last_error,'REPAIR_PHASE_LEASE_EXHAUSTED'),
        error_code=coalesce(error_code,'REPAIR_PHASE_LEASE_EXHAUSTED'), updated_at=p_now
    where status='leased' and lease_expires_at <= p_now and attempt_count + 1 >= max_attempts;

  update public.paris_repair_phase_jobs
    set status='queued', attempt_count=attempt_count+1, lease_owner=null,
        lease_expires_at=null, updated_at=p_now
    where status='leased' and lease_expires_at <= p_now and attempt_count + 1 < max_attempts;

  update public.paris_repair_phase_jobs
    set status='dead_letter', dead_lettered_at=p_now,
        last_error=coalesce(last_error,'REPAIR_PHASE_ATTEMPTS_EXHAUSTED'),
        error_code=coalesce(error_code,'REPAIR_PHASE_ATTEMPTS_EXHAUSTED'), updated_at=p_now
    where status='queued' and attempt_count >= max_attempts;

  select * into v_job
    from public.paris_repair_phase_jobs
    where status='queued' and attempt_count < max_attempts
      and (p_repair_id is null or repair_id = p_repair_id)
    order by created_at asc
    for update skip locked
    limit 1;
  if not found then return; end if;

  update public.paris_repair_phase_jobs
    set status='leased', lease_owner=p_worker_id,
        lease_expires_at=p_now + (p_lease_ms || ' milliseconds')::interval,
        heartbeat_at=p_now, lease_count=lease_count+1, updated_at=p_now
    where id=v_job.id
    returning * into v_job;
  return next v_job;
end;
$$;
revoke all on function public.claim_paris_repair_phase_job(text,timestamptz,integer,uuid) from public, anon, authenticated;
grant execute on function public.claim_paris_repair_phase_job(text,timestamptz,integer,uuid) to service_role;
