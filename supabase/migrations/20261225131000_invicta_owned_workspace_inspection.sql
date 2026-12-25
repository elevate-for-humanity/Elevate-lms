-- Invicta dedicated zero-cost, read-only workspace verification. No platform
-- checkout, provider inference, browser mutation or customer project writes.
-- The existing Studio graph and checkpoint are created atomically. Only the
-- service-role admissions/worker may invoke these RPCs.
create or replace function public.admit_invicta_workspace_inspection_v1(
  p_user_id uuid, p_request_id uuid, p_limit integer
) returns jsonb language plpgsql set search_path='' as $$
declare
  w public.invicta_customer_workspaces%rowtype;
  r public.studio_runs%rowtype;
  v_plan_id text := 'invicta-inspect:' || p_request_id::text;
  v_plan jsonb;
  v_scope jsonb;
  v_graph jsonb;
  v_version integer;
  v_admin boolean;
begin
  if p_user_id is null or p_request_id is null or (p_limit is not null and p_limit < 1)
    then raise check_violation using message='INVICTA_ADMISSION_INVALID'; end if;
  select coalesce(role in ('admin','super_admin'),false) into v_admin
    from public.profiles where id=p_user_id;
  if not found or (p_limit is null and not coalesce(v_admin,false)) then
    raise check_violation using message='INVICTA_ADMISSION_INVALID';
  end if;
  -- The owner lock serializes every invocation of this customer admission,
  -- including the count and canonical graph insert; duplicate request IDs
  -- return the original run before considering current capacity.
  perform pg_advisory_xact_lock(hashtextextended('invicta:'||p_user_id::text,0));
  select * into r from public.studio_runs
    where user_id=p_user_id and idempotency_key='plan:'||v_plan_id;
  if found then
    if r.context->>'invicta_execution_kind' is distinct from 'workspace_inspection'
      then raise check_violation using message='INVICTA_REQUEST_COLLISION'; end if;
    return jsonb_build_object('status','accepted','run_id',r.id,'plan_id',v_plan_id,
      'plan_status',r.status,'duplicate',true,'scope',r.context->'invicta_scope');
  end if;
  select * into w from public.invicta_customer_workspaces where user_id=p_user_id for share;
  if not found or w.status<>'ready' or not w.github_connected or not w.supabase_connected
    or w.github_repo_full_name is null or w.supabase_project_ref is null then
    return jsonb_build_object('status','workspace_not_ready');
  end if;
  if p_limit is not null and (select count(*) from public.studio_runs
    where user_id=p_user_id and status not in ('completed','failed','canceled')) >= p_limit then
    return jsonb_build_object('status','capacity');
  end if;
  v_scope:=jsonb_build_object('workspace_id',w.id,'user_id',p_user_id,
    'repo',w.github_repo_full_name,'project_ref',w.supabase_project_ref);
  v_plan:=jsonb_build_object('id',v_plan_id,'goal','Verify my workspace (read only)',
    'status','pending','created_at',statement_timestamp(),'steps',jsonb_build_array(
      jsonb_build_object('id','scope-readback','order',1,'title','Verify customer-owned workspace',
        'command','Read GitHub and Supabase resource identities','status','pending',
        'runner','invicta-workspace-inspection','max_attempts',3)));
  v_graph:=public.ensure_studio_plan_graph_v1(
    jsonb_build_object('user_id',p_user_id,'context',jsonb_build_object(
      'plan_id',v_plan_id,'invicta_execution_kind','workspace_inspection','invicta_scope',v_scope),
      'command','Verify my workspace (read only)','goal','Verify my workspace (read only)',
      'idempotency_key','plan:'||v_plan_id),
    jsonb_build_array(jsonb_build_object('ordinal',1,'name','Verify customer-owned workspace',
      'specialist','invicta-workspace-inspection','status','pending','required',true,
      'input',jsonb_build_object('plan_step_id','scope-readback'),
      'output','{}'::jsonb,'evidence','[]'::jsonb,'max_attempts',3)),
    '[]'::jsonb);
  v_version:=public.project_studio_plan_checkpoint_v1((v_graph->>'id')::uuid,p_user_id,null,
    (v_graph->>'checkpoint_version')::integer,v_plan,false);
  if v_version is null then raise check_violation using message='INVICTA_CHECKPOINT_UNVERIFIED'; end if;
  insert into public.studio_run_events(run_id,event_type,level,message,payload)
  values((v_graph->>'id')::uuid,'invicta.job.submitted','info',
    'Read-only workspace verification queued; no model or credits used.',
    jsonb_build_object('job_kind','studio','operation','workspace_inspection','credit_cost',0,
      'target_repo',w.github_repo_full_name,'target_supabase_ref',w.supabase_project_ref,'model_used',false));
  return jsonb_build_object('status','accepted','run_id',v_graph->>'id','plan_id',v_plan_id,
    'plan_status','planning','duplicate',false,'scope',v_scope);
end;
$$;

create or replace function public.claim_invicta_workspace_inspection_v1(p_run_id uuid)
returns jsonb language plpgsql set search_path='' as $$
declare
  r public.studio_runs%rowtype;
  s public.studio_run_steps%rowtype;
  v_token uuid := gen_random_uuid();
  v_plan jsonb;
  v_version integer;
  v_scope_valid boolean;
  v_reason text;
begin
  select * into r from public.studio_runs where id=p_run_id for update;
  if not found or r.context->>'invicta_execution_kind' is distinct from 'workspace_inspection'
    or r.status not in ('planning','executing') then return null; end if;
  -- Recheck the actual owner and bound resources before any outbound provider read.
  v_scope_valid:=r.context->'invicta_scope'->>'user_id' is not distinct from r.user_id::text and exists (
    select 1 from public.invicta_customer_workspaces w where w.user_id=r.user_id
      and w.status='ready' and w.github_connected and w.supabase_connected
      and w.id::text=r.context->'invicta_scope'->>'workspace_id'
      and w.github_repo_full_name=r.context->'invicta_scope'->>'repo'
      and w.supabase_project_ref=r.context->'invicta_scope'->>'project_ref');
  select * into s from public.studio_run_steps where run_id=p_run_id and input->>'plan_step_id'='scope-readback' for update;
  if not found or s.status not in ('pending','ready','running') then return null; end if;
  if s.status='running' and coalesce((s.output->>'lease_expires_at')::timestamptz,'-infinity') > statement_timestamp()
    then return null; end if;
  if not v_scope_valid or s.attempts >= s.max_attempts then
    v_reason:=case when not v_scope_valid then 'Workspace owner or resource binding changed' else 'Workspace inspection retry limit reached' end;
    select coalesce(content,value)::jsonb into v_plan from public.ai_memory where scope='plan'
      and key=r.idempotency_key and user_id=r.user_id and tenant_id is null and agent_id is null;
    v_plan:=jsonb_set(jsonb_set(v_plan,'{status}','"failed"'),'{steps,0,status}','"failed"');
    update public.studio_run_steps set status='failed',error=jsonb_build_object('message',v_reason),
      completed_at=statement_timestamp(),updated_at=statement_timestamp() where id=s.id;
    v_version:=public.project_studio_plan_checkpoint_v1(r.id,r.user_id,null,r.checkpoint_version,v_plan,true);
    if v_version is null then raise check_violation using message='INVICTA_CHECKPOINT_UNVERIFIED'; end if;
    insert into public.studio_run_events(run_id,step_id,event_type,level,message)
      values(r.id,s.id,'step.failed','error',v_reason);
    return null;
  end if;
  update public.studio_run_steps set status='running',attempts=attempts+1,
    started_at=coalesce(started_at,statement_timestamp()),updated_at=statement_timestamp(),
    output=jsonb_build_object('lease_token_hash',encode(sha256(convert_to(v_token::text,'UTF8')),'hex'),'lease_expires_at',statement_timestamp()+interval '2 minutes')
    where id=s.id;
  update public.studio_runs set status='executing',active_step_id=s.id,
    started_at=coalesce(started_at,statement_timestamp()),updated_at=statement_timestamp() where id=r.id;
  insert into public.studio_run_events(run_id,step_id,event_type,level,message,payload)
    values(r.id,s.id,'step.started','info','Verifying customer workspace identities',
      jsonb_build_object('attempt',s.attempts+1));
  return jsonb_build_object('scope',r.context->'invicta_scope','token',v_token);
end;
$$;

create or replace function public.finish_invicta_workspace_inspection_v1(
  p_run_id uuid,p_token uuid,p_evidence jsonb,p_error text
) returns boolean language plpgsql set search_path='' as $$
declare
  r public.studio_runs%rowtype;
  s public.studio_run_steps%rowtype;
  w public.invicta_customer_workspaces%rowtype;
  v_scope jsonb;
  v_plan jsonb;
  v_version integer;
  v_success boolean;
  v_proof jsonb;
  v_reason text;
begin
  select * into r from public.studio_runs where id=p_run_id for update;
  if not found or r.context->>'invicta_execution_kind' is distinct from 'workspace_inspection'
    or r.status<>'executing' then return false; end if;
  select * into s from public.studio_run_steps where run_id=r.id and input->>'plan_step_id'='scope-readback' for update;
  if not found or s.status<>'running' or p_token is null or s.output->>'lease_token_hash' is distinct from encode(sha256(convert_to(p_token::text,'UTF8')),'hex')
    or (s.output->>'lease_expires_at')::timestamptz <= statement_timestamp() then return false; end if;
  v_scope:=r.context->'invicta_scope';
  select * into w from public.invicta_customer_workspaces where user_id=r.user_id for share;
  v_success:=found and w.status='ready' and w.github_connected and w.supabase_connected
    and w.id::text=v_scope->>'workspace_id' and w.github_repo_full_name=v_scope->>'repo'
    and w.supabase_project_ref=v_scope->>'project_ref' and p_error is null
    and p_evidence->>'operation'='workspace_identity_readback'
    and p_evidence->>'repo'=v_scope->>'repo' and p_evidence->>'project_ref'=v_scope->>'project_ref'
    and p_evidence->>'commit' ~ '^[a-f0-9]{40}$'
    and p_evidence->>'read_only'='true' and p_evidence->>'model_used'='false'
    and p_evidence->>'code_changed'='false';
  v_success:=coalesce(v_success,false);
  v_reason:=case when p_error ~ '^INVICTA_[A-Z0-9_]{1,70}$' then p_error
    else 'INVICTA_WORKSPACE_PROOF_UNVERIFIED' end;
  v_proof:=case when v_success then jsonb_build_object('source','customer_provider_readback',
    'repo',v_scope->>'repo','project_ref',v_scope->>'project_ref','commit',p_evidence->>'commit',
    'branch',left(p_evidence->>'branch',200),'project_status',left(p_evidence->>'project_status',100),
    'read_only',true,'model_used',false,'code_changed',false)
    else jsonb_build_object('reason',v_reason,'read_only',true,'code_changed',false) end;
  select coalesce(content,value)::jsonb into v_plan from public.ai_memory where scope='plan'
    and key=r.idempotency_key and user_id=r.user_id and tenant_id is null and agent_id is null;
  if v_plan is null then raise check_violation using message='INVICTA_CHECKPOINT_UNVERIFIED'; end if;
  v_plan:=jsonb_set(jsonb_set(v_plan,'{status}',to_jsonb(case when v_success then 'done' else 'failed' end)),
    '{steps,0,status}',to_jsonb(case when v_success then 'done' else 'failed' end));
  update public.studio_run_steps set status=case when v_success then 'verified' else 'failed' end,
    output=v_proof,evidence=case when v_success then jsonb_build_array(v_proof) else '[]'::jsonb end,
    error=case when v_success then null else jsonb_build_object('message',v_reason) end,
    completed_at=statement_timestamp(),updated_at=statement_timestamp() where id=s.id;
  v_version:=public.project_studio_plan_checkpoint_v1(r.id,r.user_id,null,r.checkpoint_version,v_plan,true);
  if v_version is null then raise check_violation using message='INVICTA_CHECKPOINT_UNVERIFIED'; end if;
  update public.studio_runs set active_step_id=null,result=v_proof,completed_at=statement_timestamp() where id=r.id;
  insert into public.studio_run_events(run_id,step_id,event_type,level,message,payload)
    values(r.id,s.id,case when v_success then 'step.verified' else 'step.failed' end,
      case when v_success then 'info' else 'error' end,
      case when v_success then 'Customer repository and project identity verified (read-only)' else 'Workspace verification failed' end,
      v_proof);
  return true;
end;
$$;
revoke all on function public.admit_invicta_workspace_inspection_v1(uuid,uuid,integer) from public,anon,authenticated;
revoke all on function public.claim_invicta_workspace_inspection_v1(uuid) from public,anon,authenticated;
revoke all on function public.finish_invicta_workspace_inspection_v1(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.admit_invicta_workspace_inspection_v1(uuid,uuid,integer) to service_role;
grant execute on function public.claim_invicta_workspace_inspection_v1(uuid) to service_role;
grant execute on function public.finish_invicta_workspace_inspection_v1(uuid,uuid,jsonb,text) to service_role;
