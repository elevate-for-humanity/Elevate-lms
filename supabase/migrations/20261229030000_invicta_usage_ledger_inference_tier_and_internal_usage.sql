-- Subscription GPU gating + internal usage control (Dec 28–29, 2026).
--
-- 1. TIER ON THE LEDGER (owner rule, Dec 28, 2026, 11:51 PM ET): the
--    GPU tier starts only for a paying Invicta customer; every other
--    customer routes to the CPU tier. provider_usage_ledger gains
--    inference_tier so the tier that SERVED each call is provable
--    from the ledger, per account. record_provider_usage_v1 gains a
--    14-argument overload that writes it; the 13-argument original
--    stays untouched for callers with no tier concept (their rows
--    keep NULL).
--
-- 2. INTERNAL USAGE CONTROL (owner rules, Dec 29, 2026, 12:01–12:03
--    AM ET): model use inside the dashboards/internal surfaces is
--    bound to a system work object and capped per person.
--    internal_usage_limits holds the owner's per-person overrides
--    (NULL fields fall back to the platform defaults in
--    lib/ai/internal-usage.ts); internal_usage_events is the
--    internal-usage ledger — allowed calls with their work object,
--    quota hits, refused unattached attempts, and virtual-assistant
--    lookups all land here, readable on the admin side. Customer
--    jobs never write here (credits/plans govern them), and PARIS
--    crew automation never writes here (the house-operations lane
--    is the platform's own engine, not a person's dashboard use).
begin;

-- ------------------------------------------------------------ tier column
alter table public.provider_usage_ledger
  add column if not exists inference_tier text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'provider_usage_ledger_inference_tier_check'
      and conrelid = 'public.provider_usage_ledger'::regclass
  ) then
    alter table public.provider_usage_ledger
      add constraint provider_usage_ledger_inference_tier_check
      check (inference_tier is null or inference_tier in ('gpu', 'cpu'));
  end if;
end
$$;

-- --------------------------------------------- tier-writing RPC overload
-- Body mirrors the 13-argument definition in
-- 20261227140000_money_truth_dunning_and_cost_metering.sql, plus the
-- tier validation and the tier column in the insert. The 14th
-- parameter deliberately has NO default: a call that does not name
-- p_inference_tier resolves to the 13-argument original, a call
-- that names it resolves here — never ambiguous.
create or replace function public.record_provider_usage_v1(
  p_scope_key text,
  p_actor_id uuid,
  p_run_id uuid,
  p_job_id uuid,
  p_artifact_fingerprint text,
  p_provider text,
  p_model text,
  p_operation text,
  p_input_units numeric,
  p_output_units numeric,
  p_actual_cost_micros bigint,
  p_latency_ms bigint,
  p_status text,
  p_inference_tier text
) returns bigint
language plpgsql
security definer
set search_path=''
as $$
declare
  v_id bigint;
begin
  if p_actual_cost_micros is null or p_actual_cost_micros < 0
     or p_input_units < 0 or p_output_units < 0
     or (p_latency_ms is not null and p_latency_ms < 0) then
    raise exception 'Invalid provider usage values';
  end if;
  if coalesce(btrim(p_artifact_fingerprint), '') = ''
     or coalesce(btrim(p_provider), '') = ''
     or coalesce(btrim(p_model), '') = ''
     or coalesce(btrim(p_operation), '') = '' then
    raise exception 'Invalid provider usage identity';
  end if;
  if p_inference_tier is not null and p_inference_tier not in ('gpu', 'cpu') then
    raise exception 'Invalid inference tier';
  end if;

  insert into public.provider_usage_ledger(
    scope_key, tenant_id, actor_id, run_id, job_id,
    artifact_fingerprint, provider, model, operation,
    input_units, output_units,
    estimated_cost_micros, actual_cost_micros, latency_ms, status,
    inference_tier
  ) values (
    p_scope_key, null, p_actor_id, p_run_id, p_job_id,
    p_artifact_fingerprint, p_provider, p_model, p_operation,
    coalesce(p_input_units, 0), coalesce(p_output_units, 0),
    p_actual_cost_micros, p_actual_cost_micros, p_latency_ms, p_status,
    p_inference_tier
  ) returning id into v_id;

  perform public.rollup_run_actual_cost(p_run_id);

  return v_id;
end
$$;

revoke all on function public.record_provider_usage_v1(text,uuid,uuid,uuid,text,text,text,text,numeric,numeric,bigint,bigint,text,text) from public, anon, authenticated;
grant execute on function public.record_provider_usage_v1(text,uuid,uuid,uuid,text,text,text,text,numeric,numeric,bigint,bigint,text,text) to service_role;

-- ------------------------------------------------------- internal control
create table if not exists public.internal_usage_limits (
  actor_id uuid primary key,
  daily_call_cap integer,
  daily_cost_cap_micros bigint,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.internal_usage_events (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  work_object_kind text not null,
  work_object_id text,
  operation text not null,
  decision text not null check (decision in (
    'allowed', 'quota_exceeded', 'refused_unattached',
    'lookup_completed', 'lookup_refused'
  )),
  input_units integer not null default 0,
  output_units integer not null default 0,
  cost_micros bigint not null default 0,
  detail jsonb,
  created_at timestamptz not null default now()
);

create index if not exists internal_usage_events_actor_created_idx
  on public.internal_usage_events (actor_id, created_at desc);

-- Service-role only, exactly like provider_usage_ledger: RLS on,
-- no policies — the admin API reads/writes through the service
-- client after its own admin guard.
alter table public.internal_usage_limits enable row level security;
alter table public.internal_usage_events enable row level security;

notify pgrst, 'reload schema';
commit;
