-- Shared reconciler: a snapshot may project only while it is still the exact
-- task revision. The step and the derived run status advance together.
create or replace function public.reconcile_studio_task_snapshot_v1(
  p_task_id uuid, p_expected_status text, p_expected_attempt integer,
  p_expected_token uuid, p_expected_updated_at timestamptz,
  p_step_status text, p_evidence jsonb, p_error jsonb
) returns boolean
language plpgsql
set search_path=''
as $$
declare
  task public.ai_tasks%rowtype;
  run public.studio_runs%rowtype;
  step public.studio_run_steps%rowtype;
  phase text;
  fail_detail jsonb;
  observed_key text;
  projected_step_status text;
  now_value timestamptz:=statement_timestamp();
begin
  select * into task from public.ai_tasks where id=p_task_id;
  if not found or task.studio_run_id is null or task.studio_run_step_id is null then return false; end if;
  select * into run from public.studio_runs where id=task.studio_run_id for update;
  if not found or run.status in ('completed','canceled') then return false; end if;
  select * into task from public.ai_tasks where id=p_task_id for update;
  if not found or task.studio_run_id is distinct from run.id
    or task.status is distinct from p_expected_status or task.attempts is distinct from p_expected_attempt
    or task.execution_token is distinct from p_expected_token
    or task.updated_at is distinct from p_expected_updated_at then return false; end if;
  if p_step_status is null or not (
    (task.status='completed' and p_step_status in ('verified','failed'))
    or (task.status in ('failed','canceled','cancelled','rolled_back') and p_step_status='failed')
    or (task.status in ('awaiting_approval','blocked') and p_step_status='blocked')
    or (task.status='running' and p_step_status='running')
  ) then return false; end if;

  select * into step from public.studio_run_steps where id=task.studio_run_step_id and run_id=run.id for update;
  if not found or step.status in ('verified','skipped')
    or (step.output->>'task_id' is not null and step.output->>'task_id' <> task.id::text) then return false; end if;
  observed_key:=jsonb_build_array(task.id,task.attempts,task.execution_token,task.updated_at,task.status)::text;
  if step.output->>'projection_key'=observed_key then return false; end if;
  -- Generic tool evidence cannot resolve a planner's specific verification
  -- rule. Preserve the exact receipt for the planner to evaluate on resume.
  projected_step_status:=case when nullif(run.context->>'plan_id','') is not null
    and task.status='completed' then 'verifying' else p_step_status end;
  update public.studio_run_steps set status=projected_step_status,
    output=output || jsonb_build_object('task_id',task.id,'projection_key',observed_key)
      || case when task.result_json is null then '{}'::jsonb else jsonb_build_object('task_receipt',task.result_json) end,
    evidence=case when projected_step_status='verified' then evidence || coalesce(p_evidence,'[]'::jsonb) else evidence end,
    error=case when projected_step_status='verifying' then null else p_error end,
    started_at=coalesce(started_at,task.started_at),
    completed_at=case when projected_step_status in ('verified','failed') then now_value else completed_at end,
    updated_at=now_value
  where id=step.id;

  select coalesce(error,'{"message":"A required Studio step failed"}'::jsonb)
    into fail_detail from public.studio_run_steps where run_id=run.id and required and status='failed'
    order by ordinal limit 1;
  if found then phase:='failed';
  elsif exists(select 1 from public.studio_run_steps where run_id=run.id and required and status in ('blocked','skipped')) then
    phase:='blocked';
  elsif exists(select 1 from public.studio_run_steps where run_id=run.id and required)
    and not exists(select 1 from public.studio_run_steps where run_id=run.id and required and status<>'verified') then
    -- A task version attests the step, not the planner's overall goal.
    -- The versioned planner checkpoint alone certifies a planner-owned run.
    phase:=case when nullif(run.context->>'plan_id','') is not null then 'executing' else 'completed' end;
  else phase:='executing'; end if;
  update public.studio_runs set status=phase,failure=fail_detail,
    completed_at=case when phase in ('completed','failed') then coalesce(completed_at,now_value) else completed_at end,
    active_step_id=case when phase='completed' then null else active_step_id end,
    updated_at=now_value
  where id=run.id;
  return true;
end;
$$;
revoke all on function public.reconcile_studio_task_snapshot_v1(uuid,text,integer,uuid,timestamptz,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.reconcile_studio_task_snapshot_v1(uuid,text,integer,uuid,timestamptz,text,jsonb,jsonb) to service_role;
