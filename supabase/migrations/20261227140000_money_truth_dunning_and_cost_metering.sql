-- Money-truth builds (Dec 27, 2026), from the authenticity audit
-- (supabase-assessment-authenticity-20261227.md §§2 and 8):
--
-- 1. OVERDUE-INVOICE DUNNING. billing_dunning_events only served
--    schedule-linked subscription renewals: billing_schedule_id was
--    NOT NULL and the stage list had no invoice ladder stages. Real
--    one-off invoices (tuition installments, app subscriptions) could
--    never be dunned. This migration lets a dunning event hang off an
--    invoice alone and adds the invoice ladder stages
--    (due_notice / overdue_7 / overdue_14 / overdue_30).
--
-- 2. ACTUAL-COST METERING. finish_paid_inference_v1 writes the usage
--    ledger row but accepts no token units, and provider_usage_ledger.
--    actual_cost_micros was NULL on every row. v2 accepts input/output
--    units and the computed actual cost, and both v2 and the new
--    record_provider_usage_v1 (for provider paths that never pass the
--    paid-inference governor — the owned 'elevate' stack) roll the
--    run's actual cost up into studio_runs.cost and the Invicta job
--    record (invicta_general_jobs.model_receipt).
begin;

-- ---------------------------------------------------------------- dunning
alter table public.billing_dunning_events
  alter column billing_schedule_id drop not null;

alter table public.billing_dunning_events
  drop constraint billing_dunning_events_stage_check;
alter table public.billing_dunning_events
  add constraint billing_dunning_events_stage_check
  check (stage in (
    'reminder','retry','grace','suspension','generation_failed','paypal_not_configured',
    'due_notice','overdue_7','overdue_14','overdue_30'
  ));

create index if not exists billing_dunning_events_invoice_stage_idx
  on public.billing_dunning_events (billing_invoice_id, stage)
  where billing_invoice_id is not null;

-- ------------------------------------------------------------- cost rollup
create or replace function public.rollup_run_actual_cost(p_run_id uuid)
returns void
language plpgsql
security definer
set search_path=''
as $$
declare
  v_micros bigint;
  v_ops integer;
begin
  if p_run_id is null then return; end if;
  select coalesce(sum(actual_cost_micros), 0), count(*)
    into v_micros, v_ops
    from public.provider_usage_ledger
   where run_id = p_run_id and actual_cost_micros is not null;
  if v_ops = 0 then return; end if;

  update public.studio_runs
     set cost = jsonb_build_object(
           'usd', round(v_micros::numeric / 1000000, 6),
           'micros', v_micros,
           'ops', v_ops,
           'source', 'provider_usage_ledger',
           'rolled_up_at', now()),
         updated_at = now()
   where id = p_run_id;

  update public.invicta_general_jobs
     set model_receipt = coalesce(model_receipt, '{}'::jsonb) || jsonb_build_object(
           'actual_cost_micros', v_micros,
           'actual_cost_usd', round(v_micros::numeric / 1000000, 6),
           'cost_ops', v_ops,
           'cost_source', 'provider_usage_ledger'),
         updated_at = now()
   where run_id = p_run_id;
end
$$;

-- ------------------------------------------- paid-inference finish, with units
create or replace function public.finish_paid_inference_v2(
  p_request_id uuid,
  p_status text,
  p_latency_ms bigint,
  p_actual_cost_micros bigint default null,
  p_provider_request_id text default null,
  p_error_category text default null,
  p_error_message text default null,
  p_result_location text default null,
  p_input_units numeric default 0,
  p_output_units numeric default 0
) returns boolean
language plpgsql
security definer
set search_path=''
as $$
declare
  v_request public.paid_inference_requests%rowtype;
begin
  if p_status not in ('completed', 'failed', 'uncertain') then
    raise exception 'Invalid terminal paid inference status';
  end if;
  if p_latency_ms < 0 or (p_actual_cost_micros is not null and p_actual_cost_micros < 0)
     or p_input_units < 0 or p_output_units < 0 then
    raise exception 'Invalid paid inference usage values';
  end if;

  update public.paid_inference_requests r
  set status = p_status,
      actual_cost_micros = p_actual_cost_micros,
      provider_request_id = p_provider_request_id,
      error_category = p_error_category,
      error_message = left(p_error_message, 2000),
      result_location = p_result_location,
      completed_at = case when p_status in ('completed', 'failed') then now() else null end,
      updated_at = now()
  where r.id = p_request_id
    and r.status in ('dispatched', 'acknowledged', 'processing', 'reconciling')
  returning r.* into v_request;

  if not found then return false; end if;

  insert into public.provider_usage_ledger(
    scope_key, tenant_id, actor_id, course_id, lesson_id, run_id, job_id,
    provider_request_id, artifact_fingerprint, provider, model, operation,
    input_units, output_units,
    estimated_cost_micros, actual_cost_micros, latency_ms, status,
    retry_classification
  ) values (
    v_request.scope_key, v_request.tenant_id, v_request.actor_id,
    v_request.course_id, v_request.lesson_id, v_request.run_id, v_request.job_id,
    v_request.id, v_request.artifact_fingerprint, v_request.provider,
    v_request.model, v_request.operation,
    coalesce(p_input_units, 0), coalesce(p_output_units, 0),
    v_request.projected_cost_micros,
    p_actual_cost_micros, p_latency_ms, p_status, p_error_category
  );

  perform public.rollup_run_actual_cost(v_request.run_id);

  return true;
end
$$;

-- ------------------------------ direct ledger write for non-governor paths
-- The owned 'elevate' stack never passes the paid-inference governor (it
-- is the platform's own infrastructure), so its calls were never metered
-- at all. This is the write path for those calls: one ledger row with the
-- computed actual cost, plus the run rollup. estimated_cost_micros is set
-- to the same computed actual — the rate-card computation is the only
-- honest estimate basis; no flat placeholder is ever written.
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
  p_status text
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

  insert into public.provider_usage_ledger(
    scope_key, tenant_id, actor_id, run_id, job_id,
    artifact_fingerprint, provider, model, operation,
    input_units, output_units,
    estimated_cost_micros, actual_cost_micros, latency_ms, status
  ) values (
    p_scope_key, null, p_actor_id, p_run_id, p_job_id,
    p_artifact_fingerprint, p_provider, p_model, p_operation,
    coalesce(p_input_units, 0), coalesce(p_output_units, 0),
    p_actual_cost_micros, p_actual_cost_micros, p_latency_ms, p_status
  ) returning id into v_id;

  perform public.rollup_run_actual_cost(p_run_id);

  return v_id;
end
$$;

revoke all on function public.rollup_run_actual_cost(uuid) from public, anon, authenticated;
revoke all on function public.finish_paid_inference_v2(uuid,text,bigint,bigint,text,text,text,text,numeric,numeric) from public, anon, authenticated;
revoke all on function public.record_provider_usage_v1(text,uuid,uuid,uuid,text,text,text,text,numeric,numeric,bigint,bigint,text) from public, anon, authenticated;
grant execute on function public.rollup_run_actual_cost(uuid) to service_role;
grant execute on function public.finish_paid_inference_v2(uuid,text,bigint,bigint,text,text,text,text,numeric,numeric) to service_role;
grant execute on function public.record_provider_usage_v1(text,uuid,uuid,uuid,text,text,text,text,numeric,numeric,bigint,bigint,text) to service_role;

notify pgrst, 'reload schema';
commit;
