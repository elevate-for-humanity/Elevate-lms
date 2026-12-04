-- Draft additive PARIS checkpoint correction; rehearse on an isolated PostgreSQL database before review.

-- No existing rows are rewritten on migration and existing role grants are unchanged.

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
      started_at = coalesce(started_at, v_now), updated_at = v_now,
      checkpoint_version = v_run.checkpoint_version + 1
  where id = p_run_id;

  insert into public.studio_run_events (run_id, step_id, event_type, level, message, payload)
  values (p_run_id, v_step.id, 'step.started', 'info', v_step.name,
    jsonb_build_object('plan_step_id', v_step.input->>'plan_step_id'));
  return v_step.id;
end;
$$;
revoke all on function public.claim_studio_run_step_atomic_v1(uuid,uuid,integer) from public, anon, authenticated;
grant execute on function public.claim_studio_run_step_atomic_v1(uuid,uuid,integer) to service_role;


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
    updated_at=now_value, checkpoint_version=run.checkpoint_version+1
  where id=run.id;
  return true;
end;
$$;
revoke all on function public.reconcile_studio_task_snapshot_v1(uuid,text,integer,uuid,timestamptz,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.reconcile_studio_task_snapshot_v1(uuid,text,integer,uuid,timestamptz,text,jsonb,jsonb) to service_role;


-- Bind the original task, its steps and any required approval before allowing
-- dispatch. The existing per-task attempt claim remains the dispatch boundary.
create or replace function public.bind_original_studio_task_v1(p_task jsonb, p_steps jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  x public.ai_tasks%rowtype;
  saved public.ai_tasks%rowtype;
  run public.studio_runs%rowtype;
  step public.studio_run_steps%rowtype;
  linked_count integer;
begin
  x := jsonb_populate_record(null::public.ai_tasks, p_task);
  select * into run from public.studio_runs where id=x.studio_run_id for update;
  if not found or run.user_id is distinct from x.user_id or run.organization_id is distinct from x.tenant_id
    or run.status in ('completed','failed','canceled') then
    raise check_violation using message='STUDIO_ORIGINAL_RUN_MISMATCH';
  end if;
  select * into step from public.studio_run_steps
  where id=x.studio_run_step_id and run_id=run.id for update;
  if not found or step.status <> 'running' or run.active_step_id is distinct from step.id
    or nullif(run.context->>'plan_id','') is null or nullif(step.input->>'plan_step_id','') is null
    or x.correlation_id is distinct from (run.context->>'plan_id') || ':' || (step.input->>'plan_step_id')
    or x.trace_id is distinct from x.correlation_id then
    raise check_violation using message='STUDIO_ORIGINAL_STEP_MISMATCH';
  end if;
  select count(*) into linked_count from public.ai_tasks where studio_run_step_id=step.id;
  if linked_count > 0 then
    select * into saved from public.ai_tasks where studio_run_step_id=step.id and studio_run_id=run.id
      and user_id=x.user_id and tenant_id is not distinct from x.tenant_id and correlation_id=x.correlation_id;
    if linked_count <> 1 or saved.id is null then
      raise check_violation using message='STUDIO_ORIGINAL_TASK_AMBIGUOUS';
    end if;
    return to_jsonb(saved);
  end if;
  -- A legacy running row without reservation evidence must not start a new task.
  if step.output->>'dispatch_state' is distinct from 'reserved'
    or jsonb_typeof(p_steps) is distinct from 'array' or jsonb_array_length(p_steps)=0
    or x.status is null or x.status not in ('planning','awaiting_approval')
    or x.requires_approval is distinct from (x.status='awaiting_approval')
    or x.approval_status is distinct from (case when x.requires_approval then 'pending' else 'not_required' end) then
    raise check_violation using message='STUDIO_ORIGINAL_TASK_NOT_PROVEN_ABSENT';
  end if;
  insert into public.ai_tasks (title,description,command,status,priority,agent_id,agent_type,requested_by,created_by,user_id,tenant_id,
    trace_id,correlation_id,conversation_id,studio_run_id,studio_run_step_id,plan,plan_json,requires_approval,approval_status,
    approval_reason,risk_tags,tool_name,tool_input)
  values (x.title,x.description,x.command,x.status,x.priority,x.agent_id,x.agent_type,x.requested_by,x.created_by,x.user_id,x.tenant_id,
    x.trace_id,x.correlation_id,x.conversation_id,x.studio_run_id,x.studio_run_step_id,x.plan,x.plan_json,x.requires_approval,x.approval_status,
    x.approval_reason,x.risk_tags,x.tool_name,x.tool_input || '{"__studioBoundBeforeDispatch":true}'::jsonb)
  returning * into saved;
  insert into public.ai_task_steps (task_id,step_order,action,name,action_type,status,input_json,tenant_id,user_id)
  select saved.id,s.ordinality-1,s.doc->>'action_type',s.doc->>'name',s.doc->>'action_type',
    case when x.requires_approval then 'awaiting_approval' else 'pending' end,
    coalesce(s.doc->'input_json','{}'::jsonb),x.tenant_id,x.user_id
  from jsonb_array_elements(p_steps) with ordinality s(doc,ordinality);
  if x.requires_approval then
    insert into public.ai_approvals (task_id,status,requested_by,reason,risk_tags,tenant_id)
    values (saved.id,'pending',x.user_id,x.approval_reason,x.risk_tags,x.tenant_id);
  end if;
  update public.studio_run_steps
  set tool_name=x.tool_name, output=output || jsonb_build_object('task_id',saved.id,'dispatch_state','ready'),
      updated_at=statement_timestamp()
  where id=step.id;
  update public.studio_runs set checkpoint_version=run.checkpoint_version+1,
    updated_at=statement_timestamp() where id=run.id;
  return to_jsonb(saved);
end;
$$;
revoke all on function public.bind_original_studio_task_v1(jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.bind_original_studio_task_v1(jsonb,jsonb) to service_role;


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
    values('plan','studio',key_value,p_plan::text,p_plan::text,jsonb_build_object('status',plan_phase,'planner_content_revision',r.checkpoint_version+1),p_user_id,p_tenant_id);
  else
    update public.ai_memory set content=p_plan::text,value=p_plan::text,
      metadata=coalesce(metadata,'{}'::jsonb) || jsonb_build_object('status',plan_phase,'planner_content_revision',r.checkpoint_version+1),
      updated_at=statement_timestamp()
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



-- Keep existing function signatures for a migration-first rolling release.
-- A legacy planner with stale content must resume only after the new caller lands.
create or replace function public.claim_studio_run_step_atomic_v2(
  p_run_id uuid, p_step_id uuid, p_user_id uuid, p_tenant_id uuid, p_expected_version integer
) returns jsonb
language plpgsql
set search_path=''
as $$
declare
  r public.studio_runs%rowtype;
  claimed uuid;
  version_after integer;
begin
  select * into r from public.studio_runs where id=p_run_id for update;
  if not found or r.user_id is distinct from p_user_id
    or r.organization_id is distinct from p_tenant_id
    or nullif(r.context->>'plan_id','') is null
    or r.checkpoint_version is distinct from p_expected_version then return null; end if;
  claimed:=public.claim_studio_run_step_atomic_v1(p_run_id,p_step_id,p_expected_version);
  if claimed is null then return null; end if;
  select checkpoint_version into version_after from public.studio_runs where id=r.id;
  return jsonb_build_object('step_id',claimed,'graph_revision',version_after);
end;
$$;
revoke all on function public.claim_studio_run_step_atomic_v2(uuid,uuid,uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.claim_studio_run_step_atomic_v2(uuid,uuid,uuid,uuid,integer) to service_role;

create or replace function public.load_studio_plan_checkpoint_v2(
  p_user_id uuid,p_tenant_id uuid,p_plan_id text
) returns jsonb
language sql
stable
set search_path=''
as $$
  select jsonb_build_object(
    'content',coalesce(m.content,m.value),
    'content_revision',case
      when (m.metadata->>'planner_content_revision') ~ '^(0|[1-9][0-9]{0,9})$' then
        case when (m.metadata->>'planner_content_revision')::bigint<=2147483647
          then (m.metadata->>'planner_content_revision')::integer end
    end,
    'run_id',r.id,'graph_revision',r.checkpoint_version,'run_state',r.status,
    'steps',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',s.id,'plan_step_id',s.input->>'plan_step_id','state',s.status,
        'dispatch_state',s.output->>'dispatch_state','task_id',s.output->>'task_id',
        'task',case when t.id is not null then jsonb_build_object(
          'id',t.id,'status',t.status,'attempts',t.attempts,
          'execution_token',t.execution_token,'updated_at',t.updated_at) end
      ) order by s.ordinal,s.id)
      from public.studio_run_steps s
      left join public.ai_tasks t on t.id::text=s.output->>'task_id' and t.studio_run_id=r.id
        and t.studio_run_step_id=s.id and t.user_id=p_user_id
        and t.tenant_id is not distinct from p_tenant_id
        and t.correlation_id=p_plan_id || ':' || (s.input->>'plan_step_id')
      where s.run_id=r.id
    ),'[]'::jsonb))
  from public.ai_memory m
  left join public.studio_runs r on r.user_id=m.user_id
    and r.organization_id is not distinct from m.tenant_id
    and r.idempotency_key='plan:'||p_plan_id and r.context->>'plan_id'=p_plan_id
  where m.scope='plan' and m.key='plan:'||p_plan_id and m.user_id=p_user_id
    and m.tenant_id is not distinct from p_tenant_id and m.agent_id is null
$$;
revoke all on function public.load_studio_plan_checkpoint_v2(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.load_studio_plan_checkpoint_v2(uuid,uuid,text) to service_role;

-- The legacy client still receives its original shape, but never gets the
-- latest graph revision attached to older content. Pre-migration unstamped
-- plans read revision zero and fail closed if the graph has advanced.
create or replace function public.load_studio_plan_checkpoint_v1(
  p_user_id uuid,p_tenant_id uuid,p_plan_id text
) returns jsonb
language sql
stable
set search_path=''
as $$
  select jsonb_build_object('content',snapshot->'content','checkpoint_version',
      coalesce((snapshot->>'content_revision')::integer,0))
  from (select public.load_studio_plan_checkpoint_v2(p_user_id,p_tenant_id,p_plan_id) snapshot) checkpoint
  where snapshot is not null
$$;
revoke all on function public.load_studio_plan_checkpoint_v1(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.load_studio_plan_checkpoint_v1(uuid,uuid,text) to service_role;

-- The application projector holds the same run lock while proving that a
-- previously observed bound worker receipt is still current. A newer worker
-- can change its own task row before the graph reconciler advances the run.
create or replace function public.project_studio_plan_checkpoint_v2(
  p_run_id uuid,p_user_id uuid,p_tenant_id uuid,p_expected_version integer,
  p_expected_content_revision integer,p_plan jsonb,p_finalize boolean,p_task_guard jsonb
) returns integer
language plpgsql
set search_path=''
as $$
declare
  r public.studio_runs%rowtype;
  snapshot jsonb;
  observed jsonb;
begin
  select * into r from public.studio_runs where id=p_run_id for update;
  if not found or r.user_id is distinct from p_user_id
    or r.organization_id is distinct from p_tenant_id
    or r.checkpoint_version is distinct from p_expected_version
    or nullif(r.context->>'plan_id','') is null
    or r.context->>'plan_id' is distinct from p_plan->>'id' then return null; end if;
  snapshot:=public.load_studio_plan_checkpoint_v2(p_user_id,p_tenant_id,r.context->>'plan_id');
  if snapshot is null or snapshot->>'run_id' is distinct from r.id::text
    or (snapshot->>'content_revision')::integer is distinct from p_expected_content_revision then return null; end if;
  if p_task_guard is not null then
    select jsonb_build_object('id',t.id,'status',t.status,'attempts',t.attempts,
      'execution_token',t.execution_token,'updated_at',t.updated_at)
    into observed
    from public.ai_tasks t
    join public.studio_run_steps s on s.run_id=r.id and s.id=t.studio_run_step_id
      and s.output->>'task_id'=t.id::text
    where t.id::text=p_task_guard->>'id' and t.studio_run_id=r.id
      and t.user_id=p_user_id and t.tenant_id is not distinct from p_tenant_id
      and t.correlation_id=(r.context->>'plan_id') || ':' || (s.input->>'plan_step_id')
    for update of t;
    if not found or observed is distinct from p_task_guard then return null; end if;
  end if;
  return public.project_studio_plan_checkpoint_v1(p_run_id,p_user_id,p_tenant_id,p_expected_version,p_plan,p_finalize);
end;
$$;
revoke all on function public.project_studio_plan_checkpoint_v2(uuid,uuid,uuid,integer,integer,jsonb,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.project_studio_plan_checkpoint_v2(uuid,uuid,uuid,integer,integer,jsonb,boolean,jsonb) to service_role;
