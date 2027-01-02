-- Keep authenticated approval, step reset, task transition and audit in one
-- transaction. Only the server-side Dev Studio auth boundary may call this.
create or replace function public.approve_studio_task_atomic_v1(p_task_id uuid, p_reviewer_id uuid)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_task public.ai_tasks%rowtype;
  v_now timestamptz := statement_timestamp();
  v_mode text;
  v_count integer;
begin
  if p_reviewer_id is null then
    raise insufficient_privilege using message = 'STUDIO_TASK_REVIEWER_REQUIRED';
  end if;
  select * into v_task from public.ai_tasks where id = p_task_id for update;
  if not found or v_task.status is distinct from 'awaiting_approval'
    or v_task.approval_status is distinct from 'pending' then
    return null;
  end if;
  -- Provider-owned confirmations cannot authorize a new local dispatch.
  if v_task.tool_name = 'openhands.execute' and v_task.correlation_id like 'paris-repair:%' then
    raise check_violation using message = 'OWN_ENGINE_PROVIDER_CONFIRMATION_REQUIRED';
  end if;

  update public.ai_approvals
  set status = 'approved', approved_by = p_reviewer_id, decided_at = v_now,
      reviewed_by = p_reviewer_id, reviewed_at = v_now
  where task_id = p_task_id and status = 'pending';
  get diagnostics v_count = row_count;
  if v_count = 0 then return null; end if;
  if v_count <> 1 then
    raise check_violation using message = 'STUDIO_TASK_APPROVAL_RECEIPT_AMBIGUOUS';
  end if;

  update public.ai_task_steps set status = 'pending'
  where task_id = p_task_id and status = 'awaiting_approval';

  v_mode := case when v_task.tool_input->>'__executionMode' = 'interactive' then 'queued' else 'planning' end;
  update public.ai_tasks set status = v_mode, requires_approval = false,
    approval_status = 'approved', updated_at = v_now where id = p_task_id;

  insert into public.dev_audit_logs (actor_id, action, resource_type, resource_id, trace_id, metadata)
  values (p_reviewer_id, 'task.approve', 'ai_tasks', p_task_id::text,
    coalesce(v_task.trace_id, v_task.correlation_id), '{}'::jsonb);
  return v_mode;
end;
$$;
revoke all on function public.approve_studio_task_atomic_v1(uuid,uuid) from public, anon, authenticated;
grant execute on function public.approve_studio_task_atomic_v1(uuid,uuid) to service_role;

-- The step, parent checkpoint and event either all advance or none do.
alter table public.studio_runs add column if not exists checkpoint_version integer not null default 0;
create or replace function public.claim_studio_run_step_atomic_v1(p_run_id uuid, p_step_id uuid, p_expected_version integer)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_run public.studio_runs%rowtype;
  v_step public.studio_run_steps%rowtype;
  v_now timestamptz := statement_timestamp();
begin
  select * into v_run from public.studio_runs where id = p_run_id for update;
  if not found or v_run.checkpoint_version is distinct from p_expected_version
    or v_run.status in ('completed','canceled','failed') then return null; end if;
  if exists (select 1 from public.studio_run_steps
      where run_id=p_run_id and id<>p_step_id and status in ('running','verifying'))
    or exists (select 1 from public.studio_run_step_dependencies d
      left join public.studio_run_steps prerequisite on prerequisite.id=d.depends_on_step_id and prerequisite.run_id=p_run_id
      where d.step_id=p_step_id and prerequisite.status is distinct from 'verified') then
    return null;
  end if;

  update public.studio_run_steps
  set status = 'running', started_at = v_now, updated_at = v_now,
      output = output || jsonb_build_object('dispatch_state', 'reserved')
  where id = p_step_id and run_id = p_run_id and status in ('pending','ready')
  returning * into v_step;
  if not found then return null; end if;

  update public.studio_runs
  set status = 'executing', active_step_id = v_step.id,
      started_at = coalesce(started_at, v_now), updated_at = v_now
  where id = p_run_id;

  insert into public.studio_run_events (run_id, step_id, event_type, level, message, payload)
  values (p_run_id, v_step.id, 'step.started', 'info', v_step.name,
    jsonb_build_object('plan_step_id', v_step.input->>'plan_step_id'));
  return v_step.id;
end;
$$;
revoke all on function public.claim_studio_run_step_atomic_v1(uuid,uuid,integer) from public, anon, authenticated;
grant execute on function public.claim_studio_run_step_atomic_v1(uuid,uuid,integer) to service_role;
