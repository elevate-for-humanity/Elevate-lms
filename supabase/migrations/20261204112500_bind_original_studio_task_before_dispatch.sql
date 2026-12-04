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
  return to_jsonb(saved);
end;
$$;
revoke all on function public.bind_original_studio_task_v1(jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.bind_original_studio_task_v1(jsonb,jsonb) to service_role;
