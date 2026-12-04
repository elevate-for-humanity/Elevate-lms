do $test$
#variable_conflict use_variable
declare
  run_id constant uuid := '55000000-0000-0000-0000-000000000001';
  owner_id constant uuid := '55000000-0000-0000-0000-000000000002';
  stranger_id constant uuid := '55000000-0000-0000-0000-000000000003';
  step_id constant uuid := '55000000-0000-0000-0000-000000000004';
  task_id constant uuid := '55000000-0000-0000-0000-000000000005';
  token_old constant uuid := '55000000-0000-0000-0000-000000000006';
  token_new constant uuid := '55000000-0000-0000-0000-000000000007';
  at_old constant timestamptz := '2026-12-04T10:00:00Z';
  at_new constant timestamptz := '2026-12-04T10:01:00Z';
  snapshot jsonb;
  current_guard jsonb;
  prior_guard jsonb;
  plan jsonb := '{"id":"fixture-atomic","status":"running","steps":[{"id":"step","status":"running"}]}';
  n bigint;
  function_id regprocedure;
  acl_count int:=0;
begin
  for function_id in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('claim_studio_run_step_atomic_v2','load_studio_plan_checkpoint_v2','project_studio_plan_checkpoint_v2')
  loop
    acl_count:=acl_count+1;
    if has_function_privilege('anon',function_id::oid,'EXECUTE')
      or has_function_privilege('authenticated',function_id::oid,'EXECUTE')
      or not has_function_privilege('service_role',function_id::oid,'EXECUTE') then
      raise exception 'fixture: invalid RPC ACL';
    end if;
  end loop;
  if acl_count<>3 then raise exception 'fixture: RPC missing'; end if;
  insert into public.studio_runs(id,user_id,idempotency_key,context,status,result) values
    (run_id,owner_id,'plan:fixture-atomic','{"plan_id":"fixture-atomic"}','executing',
    '{"accepted_sha":"fixture-only","deployment_id":"original-deployment"}');
  insert into public.studio_run_steps(id,run_id,ordinal,required,name,status,input) values
    (step_id,run_id,0,true,'fixture step','ready','{"plan_step_id":"step"}');
  insert into public.ai_memory(user_id,scope,category,key) values (owner_id,'plan','fixture','plan:fixture-atomic');
  snapshot := public.load_studio_plan_checkpoint_v2(owner_id,null,'fixture-atomic');
  if snapshot->'content' is distinct from 'null'::jsonb or snapshot->'content_revision' is distinct from 'null'::jsonb
    or snapshot->>'graph_revision' is distinct from '0'
    or public.load_studio_plan_checkpoint_v2(stranger_id,null,'fixture-atomic') is not null then
    raise exception 'fixture: null legacy or owner isolation';
  end if;
  if public.claim_studio_run_step_atomic_v2(run_id,step_id,stranger_id,null,0) is not null
    or public.claim_studio_run_step_atomic_v2(run_id,step_id,owner_id,stranger_id,0) is not null then
    raise exception 'fixture: foreign claim';
  end if;
  begin
    perform public.claim_studio_run_step_atomic_v2(run_id,step_id,owner_id,null,0);
    raise exception using errcode='F0000', message='fixture intentional transaction interruption';
  exception when sqlstate 'F0000' then null;
  end;
  select count(*) into n from public.studio_run_events e where e.run_id=run_id;
  if n<>0 or (select status from public.studio_run_steps where id=step_id)<>'ready'
    or (select checkpoint_version from public.studio_runs where id=run_id)<>0 then
    raise exception 'fixture: interruption leaked writes';
  end if;

  snapshot:=public.claim_studio_run_step_atomic_v2(run_id,step_id,owner_id,null,0);
  if snapshot->>'graph_revision' is distinct from '1'
    or public.claim_studio_run_step_atomic_v2(run_id,step_id,owner_id,null,0) is not null
    or public.claim_studio_run_step_atomic_v2(run_id,step_id,owner_id,null,1) is not null then
    raise exception 'fixture: claim did not fence duplicates';
  end if;
  if (public.load_studio_plan_checkpoint_v1(owner_id,null,'fixture-atomic')->>'checkpoint_version') is distinct from '0'
    or public.project_studio_plan_checkpoint_v1(run_id,owner_id,null,0,plan,false) is not null then
    raise exception 'fixture: legacy content minted latest graph revision';
  end if;
  if public.project_studio_plan_checkpoint_v2(run_id,owner_id,null,1,null,plan,false,null) is distinct from 2 then
    raise exception 'fixture: null legacy content could not be advanced';
  end if;
  if public.project_studio_plan_checkpoint_v2(run_id,owner_id,null,2,null,plan,false,null) is not null then
    raise exception 'fixture: content revision is not authoritative';
  end if;
  insert into public.ai_tasks(id,studio_run_id,studio_run_step_id,user_id,status,attempts,execution_token,updated_at,started_at,correlation_id)
    values(task_id,run_id,step_id,owner_id,'running',1,token_old,at_old,at_old,'fixture-atomic:step');
  update public.studio_run_steps set output=output||jsonb_build_object('task_id',task_id,'deployment_id','original-deployment') where id=step_id;
  plan:=jsonb_set(plan,'{steps,0,task_id}',to_jsonb(task_id));
  prior_guard:=public.load_studio_plan_checkpoint_v2(owner_id,null,'fixture-atomic')#>'{steps,0,task}';
  update public.ai_tasks set status='completed',attempts=2,execution_token=token_new,updated_at=at_new,
    result_json='{"deployment_id":"original-deployment","receipt":"fixture-worker-receipt"}' where id=task_id;
  if prior_guard is null or public.project_studio_plan_checkpoint_v2(run_id,owner_id,null,2,2,plan,false,prior_guard) is not null
    or public.reconcile_studio_task_snapshot_v1(task_id,'running',1,token_old,at_old,'running','[]',null) then
    raise exception 'fixture: stale writer survived a task-only revision change';
  end if;
  if not public.reconcile_studio_task_snapshot_v1(task_id,'completed',2,token_new,at_new,'verified','[]',null) then
    raise exception 'fixture: current worker receipt refused';
  end if;
  if public.reconcile_studio_task_snapshot_v1(task_id,'completed',2,token_new,at_new,'verified','[]',null) then
    raise exception 'fixture: reconciliation not once-only';
  end if;
  snapshot:=public.load_studio_plan_checkpoint_v2(owner_id,null,'fixture-atomic');
  current_guard:=snapshot#>'{steps,0,task}';
  if snapshot->>'graph_revision' is distinct from '3' or snapshot->>'content_revision' is distinct from '2'
    or snapshot#>>'{steps,0,state}' is distinct from 'verifying'
    or (select output#>>'{task_receipt,receipt}' from public.studio_run_steps where id=step_id) is distinct from 'fixture-worker-receipt'
    or (select result->>'deployment_id' from public.studio_runs where id=run_id) is distinct from 'original-deployment'
    or current_guard->>'execution_token' is distinct from token_new::text then
    raise exception 'fixture: owned graph or original worker evidence lost';
  end if;
  if public.project_studio_plan_checkpoint_v2(run_id,owner_id,null,3,2,plan,false,current_guard) is distinct from 4 then
    raise exception 'fixture: freshest owned projection was refused';
  end if;
end
$test$;
