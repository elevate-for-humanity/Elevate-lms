-- Create the full canonical plan graph at once, or return the exact original.
create or replace function public.ensure_studio_plan_graph_v1(p_run jsonb,p_steps jsonb,p_dependencies jsonb)
returns jsonb
language plpgsql
set search_path=''
as $$
declare
  x public.studio_runs%rowtype;
  v_run public.studio_runs%rowtype;
  v_ids jsonb;
  v_new boolean;
  v_dependencies integer;
begin
  x:=jsonb_populate_record(null::public.studio_runs,p_run);
  if x.user_id is null or nullif(x.context->>'plan_id','') is null
    or x.idempotency_key is distinct from 'plan:'||(x.context->>'plan_id')
    or jsonb_typeof(p_steps) is distinct from 'array' or jsonb_array_length(p_steps)>250
    or jsonb_typeof(p_dependencies) is distinct from 'array' or jsonb_array_length(p_dependencies)>10000 then
    raise check_violation using message='STUDIO_GRAPH_IDENTITY_REQUIRED';
  end if;
  insert into public.studio_runs(conversation_id,user_id,organization_id,course_id,command,goal,status,context,idempotency_key)
    values(x.conversation_id,x.user_id,x.organization_id,x.course_id,x.command,x.goal,'planning',x.context,x.idempotency_key)
    on conflict(user_id,idempotency_key) do nothing returning * into v_run;
  v_new:=found;
  if not v_new then
    select * into v_run from public.studio_runs
      where user_id=x.user_id and idempotency_key=x.idempotency_key for update;
    if not found or v_run.organization_id is distinct from x.organization_id
      or v_run.context->>'plan_id' is distinct from x.context->>'plan_id' then
      raise check_violation using message='STUDIO_ORIGINAL_GRAPH_MISMATCH';
    end if;
  else
    insert into public.studio_run_steps(run_id,ordinal,name,specialist,status,required,input,output,evidence,max_attempts)
      select v_run.id,s.ordinal,s.name,s.specialist,s.status,s.required,s.input,s.output,s.evidence,s.max_attempts
      from jsonb_populate_recordset(null::public.studio_run_steps,p_steps) s;
    insert into public.studio_run_step_dependencies(step_id,depends_on_step_id)
      select s.id, prereq.id
      from jsonb_to_recordset(p_dependencies) d(step_key text,depends_on_key text)
      join public.studio_run_steps s on s.run_id=v_run.id and s.input->>'plan_step_id'=d.step_key
      join public.studio_run_steps prereq on prereq.run_id=v_run.id and prereq.input->>'plan_step_id'=d.depends_on_key;
    get diagnostics v_dependencies = row_count;
    if v_dependencies <> jsonb_array_length(p_dependencies) then
      raise check_violation using message='STUDIO_GRAPH_DEPENDENCY_MISSING';
    end if;
    insert into public.studio_run_events(run_id,event_type,level,message,payload)
      values(v_run.id,'run.created','info','Studio run created from plan',
        jsonb_build_object('plan_id',x.context->>'plan_id','step_count',jsonb_array_length(p_steps)));
  end if;
  select coalesce(jsonb_object_agg(s.input->>'plan_step_id',s.id),'{}'::jsonb) into v_ids
    from public.studio_run_steps s where s.run_id=v_run.id and nullif(s.input->>'plan_step_id','') is not null;
  if (select count(*) from jsonb_object_keys(v_ids)) <> jsonb_array_length(p_steps)
    or exists(select 1 from jsonb_array_elements(p_steps) e where
      not (v_ids ? coalesce(e->'input'->>'plan_step_id','')))
    or exists(select 1 from jsonb_to_recordset(p_dependencies) d(step_key text,depends_on_key text)
      where not exists(select 1 from public.studio_run_step_dependencies links
        where links.step_id::text=v_ids->>d.step_key
          and links.depends_on_step_id::text=v_ids->>d.depends_on_key)) then
    raise check_violation using message='STUDIO_ORIGINAL_GRAPH_INCOMPLETE';
  end if;
  return jsonb_build_object('id',v_run.id,'steps',v_ids,'checkpoint_version',coalesce(to_jsonb(v_run)->>'checkpoint_version','0'));
end;
$$;
revoke all on function public.ensure_studio_plan_graph_v1(jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ensure_studio_plan_graph_v1(jsonb,jsonb,jsonb) to service_role;
