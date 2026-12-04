-- Version the planner projection; execution receipts remain owned by the task
-- and provider ledgers. Commit the plan view and its parent status together.
alter table public.studio_runs add column if not exists checkpoint_version integer not null default 0;

create or replace function public.project_studio_plan_checkpoint_v1(
  p_run_id uuid, p_user_id uuid, p_tenant_id uuid, p_expected_version integer,
  p_plan jsonb, p_finalize boolean
) returns integer
language plpgsql
set search_path=''
as $$
declare
  r public.studio_runs%rowtype;
  key_value text;
  plan_phase text;
  graph_status text;
  memory_id uuid;
begin
  select * into r from public.studio_runs where id=p_run_id for update;
  if not found or r.user_id is distinct from p_user_id or r.organization_id is distinct from p_tenant_id
    or r.checkpoint_version is distinct from p_expected_version
    or r.context->>'plan_id' is distinct from p_plan->>'id' then return null; end if;
  if jsonb_typeof(p_plan->'steps') is distinct from 'array'
    or jsonb_array_length(p_plan->'steps') > 250
    or p_finalize is null then raise check_violation using message='STUDIO_PLAN_PROJECTION_INVALID'; end if;
  plan_phase:=p_plan->>'status';
  if plan_phase is null or plan_phase not in ('running','awaiting_approval','failed','done','pending') then
    raise check_violation using message='STUDIO_PLAN_PROJECTION_INVALID';
  end if;
  if r.status in ('completed','canceled') and (plan_phase <> 'done' or r.status='canceled') then return null; end if;

  -- Lock the run's steps in stable order; never allow planner JSON to erase an
  -- authoritative verified edge or substitute a different task ID.
  perform 1 from public.studio_run_steps where run_id=r.id order by id for update;
  if exists (
      select 1 from public.studio_run_steps s
      left join lateral (
        select e from jsonb_array_elements(p_plan->'steps') e
        where e->>'id'=s.input->>'plan_step_id'
      ) incoming on true
      left join public.ai_tasks bound on bound.id::text=s.output->>'task_id'
        and bound.studio_run_id=r.id and bound.studio_run_step_id=s.id
      where s.run_id=r.id and (
        (s.status='verified' and incoming.e->>'status' is distinct from 'done')
        or (s.status='blocked' and incoming.e->>'status' is distinct from 'awaiting_approval'
          and not (bound.status is not distinct from 'blocked' and incoming.e->>'status' is not distinct from 'failed'))
        or (s.status='failed' and incoming.e->>'status' is distinct from 'failed')
        or (incoming.e->>'status'='failed' and bound.status in ('planning','queued','running','awaiting_approval'))
        or (incoming.e->>'status'='awaiting_approval' and bound.id is not null and bound.status not in ('awaiting_approval','blocked'))
        or (s.output->>'task_id' is not null and incoming.e->>'task_id' is distinct from s.output->>'task_id')
      )
  ) then return null; end if;

  if p_finalize then
    graph_status:=case plan_phase when 'done' then 'completed' when 'failed' then 'failed'
      when 'awaiting_approval' then 'blocked' else 'executing' end;
    if graph_status='completed' and (
      not exists (select 1 from public.studio_run_steps where run_id=r.id and required)
      or exists (select 1 from public.studio_run_steps where run_id=r.id and required and status<>'verified')
    ) then return null; end if;
    if r.status='failed' and graph_status not in ('failed','completed') then return null; end if;
    update public.studio_run_steps s
    set status='skipped',required=false,output=s.output || jsonb_build_object('reason',coalesce(e->>'error','Dependency did not verify')),
      updated_at=statement_timestamp()
    from jsonb_array_elements(p_plan->'steps') e
    where s.run_id=r.id and s.input->>'plan_step_id'=e->>'id' and e->>'status'='skipped'
      and s.status in ('pending','ready') and s.output->>'task_id' is null;
    update public.studio_run_steps s
    set status='blocked',output=s.output || jsonb_build_object('reason','Authorized approval required'),
      updated_at=statement_timestamp()
    from jsonb_array_elements(p_plan->'steps') e, public.ai_tasks task
    where s.run_id=r.id and s.input->>'plan_step_id'=e->>'id' and e->>'status'='awaiting_approval'
      and task.id::text=e->>'task_id' and task.studio_run_id=r.id and task.studio_run_step_id=s.id
      and task.status='awaiting_approval' and s.status in ('pending','ready','running');
  end if;

  key_value:='plan:'||(p_plan->>'id');
  select m.id into memory_id from public.ai_memory m where m.scope='plan' and m.key=key_value
    and m.user_id=p_user_id and m.tenant_id is not distinct from p_tenant_id
    and m.agent_id is null for update;
  if memory_id is null then
    insert into public.ai_memory(scope,category,key,value,content,metadata,user_id,tenant_id)
    values('plan','studio',key_value,p_plan::text,p_plan::text,jsonb_build_object('status',plan_phase),p_user_id,p_tenant_id);
  else
    update public.ai_memory set content=p_plan::text,value=p_plan::text,
      metadata=metadata || jsonb_build_object('status',plan_phase),updated_at=statement_timestamp()
    where id=memory_id;
  end if;

  update public.studio_runs set checkpoint_version=r.checkpoint_version+1,
    status=coalesce(graph_status,r.status),
    active_step_id=case when graph_status='completed' then null else r.active_step_id end,
    completed_at=case when graph_status='completed' then coalesce(r.completed_at,statement_timestamp()) else r.completed_at end,
    updated_at=statement_timestamp()
  where id=r.id;
  return r.checkpoint_version+1;
end;
$$;
revoke all on function public.project_studio_plan_checkpoint_v1(uuid,uuid,uuid,integer,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.project_studio_plan_checkpoint_v1(uuid,uuid,uuid,integer,jsonb,boolean) to service_role;

-- Planner evaluation may annotate the step, but may not wipe or relabel an
-- authoritative receipt. It shares the same optimistic run revision.
create or replace function public.note_studio_planner_step_outcome_v1(
  p_run_id uuid,p_step_id uuid,p_user_id uuid,p_tenant_id uuid,p_expected_version integer,
  p_task_id uuid,p_outcome text,p_note jsonb,p_task_status text,p_task_attempt integer,
  p_task_token uuid,p_task_updated_at timestamptz
) returns integer
language plpgsql
set search_path=''
as $$
declare
  r public.studio_runs%rowtype;
  s public.studio_run_steps%rowtype;
  task public.ai_tasks%rowtype;
begin
  select * into r from public.studio_runs where id=p_run_id for update;
  if not found or r.user_id is distinct from p_user_id or r.organization_id is distinct from p_tenant_id
    or r.checkpoint_version is distinct from p_expected_version or r.status='canceled' then return null; end if;
  select * into task from public.ai_tasks where id=p_task_id and studio_run_id=r.id
    and studio_run_step_id=p_step_id and user_id=p_user_id
    and tenant_id is not distinct from p_tenant_id for update;
  if not found or task.status is distinct from p_task_status
    or task.attempts is distinct from p_task_attempt or task.execution_token is distinct from p_task_token
    or task.updated_at is distinct from p_task_updated_at then return null; end if;
  if p_outcome='failed' and task.status not in ('completed','failed','blocked','canceled','cancelled','rolled_back') then
    return null;
  end if;
  select * into s from public.studio_run_steps where id=p_step_id and run_id=r.id for update;
  if not found or p_outcome is null or p_outcome not in ('verified','failed') then return null; end if;
  if p_task_id is not null and s.output->>'task_id' is distinct from p_task_id::text then return null; end if;
  if s.status='verified' or r.status='completed' then
    if p_outcome='verified' and s.status='verified' and p_task_id is not null then return r.checkpoint_version; end if;
    return null;
  end if;
  if p_outcome='verified' and (p_task_id is null or not exists(
    select 1 from public.ai_tasks where id=p_task_id and studio_run_id=r.id and studio_run_step_id=s.id and status='completed'
  )) then return null; end if;
  update public.studio_run_steps set status=p_outcome,
    error=case when p_outcome='failed' then p_note else error end,
    evidence=case when p_outcome='verified' then evidence || jsonb_build_array(p_note) else evidence end,
    output=output || case when p_outcome='verified' then '{"verified":true}'::jsonb else '{}'::jsonb end,
    completed_at=coalesce(completed_at,statement_timestamp()),updated_at=statement_timestamp()
  where id=s.id;
  update public.studio_runs set checkpoint_version=r.checkpoint_version+1,
    updated_at=statement_timestamp() where id=r.id;
  return r.checkpoint_version+1;
end;
$$;
revoke all on function public.note_studio_planner_step_outcome_v1(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,text,integer,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.note_studio_planner_step_outcome_v1(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,text,integer,uuid,timestamptz) to service_role;

-- Bind a resume to the revision observed with its actual saved content. A
-- following graph lookup must never give older content a newer revision.
create or replace function public.load_studio_plan_checkpoint_v1(
  p_user_id uuid,p_tenant_id uuid,p_plan_id text
) returns jsonb
language sql
stable
set search_path=''
as $$
  select jsonb_build_object('content',m.content,'checkpoint_version',coalesce(r.checkpoint_version,0))
  from public.ai_memory m
  left join public.studio_runs r on r.user_id=m.user_id and r.organization_id is not distinct from m.tenant_id
    and r.idempotency_key='plan:'||p_plan_id and r.context->>'plan_id'=p_plan_id
  where m.scope='plan' and m.key='plan:'||p_plan_id and m.user_id=p_user_id
    and m.tenant_id is not distinct from p_tenant_id and m.agent_id is null
$$;
revoke all on function public.load_studio_plan_checkpoint_v1(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.load_studio_plan_checkpoint_v1(uuid,uuid,text) to service_role;
