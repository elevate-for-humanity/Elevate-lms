-- Customer-owned bounded coding candidate ledger (not enabled by the public
-- entrypoint until its worker and provider are independently accepted).
-- Canonical Studio graph, scoped candidate ledger and existing credit wallet
-- are created in a single transaction. Customer source never enters this table.
create table if not exists public.invicta_candidate_jobs(
  run_id uuid primary key references public.studio_runs(id) on delete restrict,
  owner_id uuid not null references auth.users(id) on delete restrict,
  request_id uuid not null,
  scope jsonb not null,
  goal text not null,
  path text not null,
  base_sha text not null check(base_sha ~ '^[a-f0-9]{40}$'),
  model_id text not null,
  intensity text not null,
  credit_receipt_id uuid not null references public.user_app_credit_ledger(id) on delete restrict,
  credit_cost integer not null check(credit_cost>=0),
  state text not null default 'reserved' check(state in ('reserved','inference_started','checkpointed','staged','reconcile','refunded')),
  dispatch_id uuid,
  model_receipt jsonb,
  checkpoint jsonb,
  result jsonb,
  refund_receipt_id uuid references public.user_app_credit_ledger(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(owner_id,request_id)
);
alter table public.invicta_candidate_jobs enable row level security;
revoke all on public.invicta_candidate_jobs from public,anon,authenticated;
grant select,insert,update on public.invicta_candidate_jobs to service_role;

create or replace function public.admit_invicta_candidate_v1(
  p_user_id uuid,p_request_id uuid,p_goal text,p_path text,p_base_sha text,p_model text,p_intensity text
) returns jsonb language plpgsql set search_path='' as $$
declare
  w public.invicta_customer_workspaces%rowtype;
  j public.invicta_candidate_jobs%rowtype;
  v_admin boolean;
  v_limit integer;
  v_cost integer;
  v_balance integer;
  v_ledger uuid;
  v_graph jsonb;
  v_plan jsonb;
  v_scope jsonb;
  v_plan_id text:='invicta-candidate:'||p_request_id::text;
  v_version integer;
begin
  if p_user_id is null or p_request_id is null or p_goal is null or length(trim(p_goal))=0 or octet_length(p_goal)>4000
    or p_path is null or p_path !~ '^(src|app|pages|components|lib)/[A-Za-z0-9_./-]+\.(ts|tsx|js|jsx|css|scss|html|md)$'
    or length(p_path)>240 or p_path ~ '(^|/)\.' or p_path ~ '//'
    or p_path ~* '(^|/)(node_modules|vendor|auth|secrets?|credentials?)(/|$)'
    or p_path ~* '(^|/)(env|auth|config|credential|secret|token|middleware)([./_-]|$)'
    or p_base_sha is null or p_base_sha !~ '^[a-f0-9]{40}$'
    or p_model not in ('elevate','gemini-flash','openai-gpt-4-1-mini')
    or p_intensity not in ('light','standard','deep')
    or p_model is null or p_intensity is null then raise check_violation using message='INVICTA_CANDIDATE_INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended('invicta:'||p_user_id::text,0));
  select * into j from public.invicta_candidate_jobs where owner_id=p_user_id and request_id=p_request_id;
  if found then
    if j.goal is distinct from p_goal or j.path is distinct from p_path or j.base_sha is distinct from p_base_sha
      or j.model_id is distinct from p_model or j.intensity is distinct from p_intensity
      then raise check_violation using message='INVICTA_IDEMPOTENCY_COLLISION'; end if;
    return jsonb_build_object('status','accepted','run_id',j.run_id,'credit_receipt_id',j.credit_receipt_id,
      'credit_cost',j.credit_cost,'scope',j.scope,'duplicate',true);
  end if;
  select role in ('admin','super_admin') into v_admin from public.profiles where id=p_user_id;
  if not found then return jsonb_build_object('status','access_denied'); end if;
  v_admin:=coalesce(v_admin,false);
  if not v_admin then
    select case when u.status='trial' then 1 else
      case when p.limits->>'parallel_sessions' ~ '^[1-9][0-9]{0,5}$' then (p.limits->>'parallel_sessions')::integer end end
      into v_limit from public.user_app_subscriptions u left join public.subscription_plans p
      on p.slug=u.plan and p.active and p.limits->>'app_slug'='invicta'
      where u.user_id=p_user_id and u.app_slug='invicta'
      and ((u.status='trial' and u.trial_ends_at>statement_timestamp())
        or (u.status='active' and u.current_period_end>statement_timestamp()))
      for share of u;
    if not found or v_limit is null then return jsonb_build_object('status','access_denied'); end if;
    if (select count(*) from public.studio_runs where user_id=p_user_id and status not in ('completed','failed','canceled'))>=v_limit
      then return jsonb_build_object('status','capacity'); end if;
  end if;
  select * into w from public.invicta_customer_workspaces where user_id=p_user_id for share;
  if not found or w.status<>'ready' or not w.github_connected or not w.supabase_connected
    or w.github_repo_full_name is null or w.supabase_project_ref is null
    then return jsonb_build_object('status','workspace_not_ready'); end if;
  -- Same currently supported catalog rates: 1/2/6. Unsupported Cloudflare
  -- profiles are rejected before debit until there is an actual usage receipt.
  v_cost:=case when v_admin then 0 when p_intensity='light' then 1 when p_intensity='standard' then 2 else 6 end;
  select balance into v_balance from public.user_app_credit_wallets where user_id=p_user_id and app_slug='invicta' for update;
  if v_cost>0 and (v_balance is null or v_balance<v_cost) then return jsonb_build_object('status','insufficient_credits'); end if;
  v_scope:=jsonb_build_object('workspace_id',w.id,'user_id',p_user_id,'repo',w.github_repo_full_name,'project_ref',w.supabase_project_ref);
  v_plan:=jsonb_build_object('id',v_plan_id,'goal',p_goal,'status','pending','created_at',statement_timestamp(),
    'steps',jsonb_build_array(jsonb_build_object('id','candidate','order',1,'status','pending','title','Stage bounded source candidate',
      'runner','invicta-customer-candidate','command','Prepare exact selected-model candidate and verify owned branch')));
  v_graph:=public.ensure_studio_plan_graph_v1(jsonb_build_object('user_id',p_user_id,
    'context',jsonb_build_object('plan_id',v_plan_id,'invicta_execution_kind','candidate_patch','invicta_scope',v_scope),
    'command',p_goal,'goal',p_goal,'idempotency_key','plan:'||v_plan_id),
    jsonb_build_array(jsonb_build_object('ordinal',1,'name','Stage bounded source candidate','specialist','invicta-customer-candidate',
      'status','pending','required',true,'input',jsonb_build_object('plan_step_id','candidate'),
      'output','{}'::jsonb,'evidence','[]'::jsonb,'max_attempts',1)),'[]'::jsonb);
  v_version:=public.project_studio_plan_checkpoint_v1((v_graph->>'id')::uuid,p_user_id,null,
    (v_graph->>'checkpoint_version')::integer,v_plan,false);
  if v_version is null then raise check_violation using message='INVICTA_CHECKPOINT_UNVERIFIED'; end if;
  if v_cost>0 then
    update public.user_app_credit_wallets set balance=balance-v_cost,lifetime_used=lifetime_used+v_cost,updated_at=statement_timestamp()
      where user_id=p_user_id and app_slug='invicta' returning balance into v_balance;
  end if;
  insert into public.user_app_credit_ledger(user_id,app_slug,operation,credits_delta,balance_after,source,metadata)
    values(p_user_id,'invicta','studio_job',-v_cost,coalesce(v_balance,0),'usage',
      jsonb_build_object('invicta_run_id',v_graph->>'id','model',p_model,'intensity',p_intensity,'reservation',true))
    returning id into v_ledger;
  insert into public.invicta_candidate_jobs(run_id,owner_id,request_id,scope,goal,path,base_sha,model_id,intensity,credit_receipt_id,credit_cost)
    values((v_graph->>'id')::uuid,p_user_id,p_request_id,v_scope,p_goal,p_path,p_base_sha,p_model,p_intensity,v_ledger,v_cost);
  insert into public.studio_run_events(run_id,event_type,level,message,payload)
    values((v_graph->>'id')::uuid,'invicta.job.submitted','info','Customer candidate reserved; no deployment claimed',
      jsonb_build_object('job_kind','studio','operation','candidate_patch','credit_cost',v_cost,'model',p_model,'intensity',p_intensity,
        'target_repo',w.github_repo_full_name,'target_supabase_ref',w.supabase_project_ref));
  return jsonb_build_object('status','accepted','run_id',v_graph->>'id','credit_receipt_id',v_ledger,
    'credit_cost',v_cost,'scope',v_scope,'duplicate',false);
end;
$$;

create or replace function public.transition_invicta_candidate_v1(p_run_id uuid,p_owner_id uuid,p_action text,p_payload jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare
 j public.invicta_candidate_jobs%rowtype;
 r public.studio_runs%rowtype;
 s public.studio_run_steps%rowtype;
 v_plan jsonb;
 v_provider text;
 v_model text;
 v_max integer;
 v_balance integer;
 v_refund uuid;
 v_version integer;
 v_success boolean;
begin
 select * into j from public.invicta_candidate_jobs where run_id=p_run_id and owner_id=p_owner_id for update;
 if not found then return null; end if;
 if not exists(select 1 from public.user_app_credit_ledger c where c.id=j.credit_receipt_id and c.user_id=j.owner_id
    and c.app_slug='invicta' and c.credits_delta=-j.credit_cost and c.metadata->>'invicta_run_id'=j.run_id::text) then return null; end if;
 v_provider:=case j.model_id when 'elevate' then 'elevate' when 'gemini-flash' then 'gemini' else 'openai' end;
 v_model:=case j.model_id when 'elevate' then 'elevate-admin-runtime' when 'gemini-flash' then 'gemini-3.8-flash' else 'gpt-4.1-mini' end;
 v_max:=case j.intensity when 'light' then 512 when 'standard' then 1536 else 4096 end;

 if p_action='begin_inference' then
   if j.state<>'reserved' or not exists(select 1 from public.invicta_customer_workspaces w where w.user_id=j.owner_id and w.status='ready'
     and w.github_connected and w.supabase_connected and w.id::text=j.scope->>'workspace_id'
     and w.github_repo_full_name=j.scope->>'repo' and w.supabase_project_ref=j.scope->>'project_ref') then return null; end if;
   update public.invicta_candidate_jobs set state='inference_started',dispatch_id=gen_random_uuid(),updated_at=statement_timestamp()
     where run_id=j.run_id returning dispatch_id into j.dispatch_id;
   return jsonb_build_object('dispatch_id',j.dispatch_id);
 elsif p_action='record_inference' then
   if jsonb_typeof(p_payload) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_payload) k where k not in ('dispatchId','provider','model','promptTokens','completionTokens','totalTokens','billingRequestId'))
     or j.state<>'inference_started' or j.model_receipt is not null or p_payload->>'dispatchId' is distinct from j.dispatch_id::text
     or p_payload->>'provider' is distinct from v_provider or p_payload->>'model' is distinct from v_model
     or coalesce((p_payload->>'promptTokens')::integer,0)<1 or coalesce((p_payload->>'completionTokens')::integer,0) not between 1 and v_max
     or coalesce((p_payload->>'totalTokens')::integer,0)<(p_payload->>'promptTokens')::integer+(p_payload->>'completionTokens')::integer then return null; end if;
   if v_provider<>'elevate' and not exists(select 1 from public.paid_inference_requests p where p.id::text=p_payload->>'billingRequestId'
      and p.actor_id=j.owner_id and p.run_id=j.run_id and p.scope_key='invicta:'||j.owner_id::text
      and p.provider=v_provider and p.model=v_model and p.status='completed') then return null; end if;
   update public.invicta_candidate_jobs set model_receipt=p_payload,updated_at=statement_timestamp() where run_id=j.run_id;
   return jsonb_build_object('ok',true);
 elsif p_action='checkpoint' then
   if jsonb_typeof(p_payload) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_payload) k where k not in ('runId','ownerId','repo','projectRef','path','baseSha','originalBlobSha','candidateBlobSha','contentDigest','inference','creditReceiptId'))
     or j.state<>'inference_started' or j.model_receipt is null or p_payload->'inference' is distinct from j.model_receipt
     or p_payload->>'runId' is distinct from j.run_id::text or p_payload->>'ownerId' is distinct from j.owner_id::text
     or p_payload->>'repo' is distinct from j.scope->>'repo' or p_payload->>'projectRef' is distinct from j.scope->>'project_ref'
     or p_payload->>'path' is distinct from j.path or p_payload->>'baseSha' is distinct from j.base_sha
     or p_payload->>'creditReceiptId' is distinct from j.credit_receipt_id::text
     or coalesce(p_payload->>'originalBlobSha','') !~ '^[a-f0-9]{40}$'
     or coalesce(p_payload->>'candidateBlobSha','') !~ '^[a-f0-9]{40}$'
     or coalesce(p_payload->>'contentDigest','') !~ '^[a-f0-9]{64}$'
     or p_payload ? 'source' or p_payload ? 'content' then return null; end if;
   update public.invicta_candidate_jobs set checkpoint=p_payload,state='checkpointed',updated_at=statement_timestamp() where run_id=j.run_id;
   return jsonb_build_object('ok',true);
 elsif p_action='staged' then
   if j.state='staged' then return case when p_payload=j.result then jsonb_build_object('ok',true) else null end; end if;
   if jsonb_typeof(p_payload) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_payload) k where k not in ('runId','repo','projectRef','branch','commit','baseSha','candidateBlobSha','contentDigest','provider','model','creditReceiptId','status','testsVerified','deploymentVerified','readyToMerge'))
     or j.state<>'checkpointed' or j.checkpoint is null
     or p_payload->>'runId' is distinct from j.run_id::text or p_payload->>'repo' is distinct from j.scope->>'repo'
     or p_payload->>'projectRef' is distinct from j.scope->>'project_ref'
     or p_payload->>'branch' is distinct from 'invicta/candidate-'||j.run_id::text or p_payload->>'baseSha' is distinct from j.base_sha
     or p_payload->>'candidateBlobSha' is distinct from j.checkpoint->>'candidateBlobSha'
     or p_payload->>'contentDigest' is distinct from j.checkpoint->>'contentDigest'
     or p_payload->>'creditReceiptId' is distinct from j.credit_receipt_id::text
     or p_payload->>'provider' is distinct from v_provider or p_payload->>'model' is distinct from v_model
     or coalesce(p_payload->>'commit','') !~ '^[a-f0-9]{40}$'
     or p_payload->>'status' is distinct from 'candidate_staged'
     or p_payload->>'testsVerified' is distinct from 'false' or p_payload->>'deploymentVerified' is distinct from 'false'
     or p_payload->>'readyToMerge' is distinct from 'false' then return null; end if;
   v_success:=true;
 elsif p_action='refund' then
   if j.state='refunded' then return jsonb_build_object('ok',true,'refund_receipt_id',j.refund_receipt_id); end if;
   -- After a checkpoint a branch write might already exist. Before a
   -- checkpoint, a known model receipt proves no publish could have started;
   -- an ambiguous unacknowledged provider call must be reconciled first.
   if not ((j.state='reserved' and p_payload->>'dispatchId' is null)
     or (j.state='inference_started' and j.model_receipt is not null
       and p_payload->>'dispatchId' is not distinct from j.dispatch_id::text)) then return null; end if;
   if j.credit_cost>0 then
     update public.user_app_credit_wallets set balance=balance+j.credit_cost,lifetime_used=lifetime_used-j.credit_cost,updated_at=statement_timestamp()
       where user_id=j.owner_id and app_slug='invicta' and lifetime_used>=j.credit_cost returning balance into v_balance;
     if not found then raise check_violation using message='INVICTA_CREDIT_REFUND_UNVERIFIED'; end if;
   else
     select balance into v_balance from public.user_app_credit_wallets where user_id=j.owner_id and app_slug='invicta';
   end if;
   insert into public.user_app_credit_ledger(user_id,app_slug,operation,credits_delta,balance_after,source,metadata)
     values(j.owner_id,'invicta','studio_job_refund',j.credit_cost,coalesce(v_balance,0),'refund',
       jsonb_build_object('invicta_run_id',j.run_id,'original_receipt',j.credit_receipt_id)) returning id into v_refund;
   v_success:=false;
 else return null;
 end if;
 -- Final projection of the narrowly scoped candidate or pre-write refund.
 select * into r from public.studio_runs where id=j.run_id and user_id=j.owner_id for update;
 if not found or r.context->>'invicta_execution_kind' is distinct from 'candidate_patch' then raise check_violation using message='INVICTA_RUN_SCOPE_MISMATCH'; end if;
 select * into s from public.studio_run_steps where run_id=r.id and input->>'plan_step_id'='candidate' for update;
 if not found then raise check_violation using message='INVICTA_STEP_MISSING'; end if;
 select coalesce(content,value)::jsonb into v_plan from public.ai_memory where scope='plan' and key=r.idempotency_key
   and user_id=j.owner_id and tenant_id is null and agent_id is null;
 if v_plan is null then raise check_violation using message='INVICTA_CHECKPOINT_MISSING'; end if;
 v_plan:=jsonb_set(jsonb_set(v_plan,'{status}',to_jsonb(case when v_success then 'done' else 'failed' end)),
   '{steps,0,status}',to_jsonb(case when v_success then 'done' else 'failed' end));
 update public.studio_run_steps set status=case when v_success then 'verified' else 'failed' end,
   output=case when v_success then p_payload else jsonb_build_object('refunded',true,'credit_receipt_id',v_refund) end,
   evidence=case when v_success then jsonb_build_array(p_payload) else '[]'::jsonb end,
   completed_at=statement_timestamp(),updated_at=statement_timestamp() where id=s.id;
 v_version:=public.project_studio_plan_checkpoint_v1(r.id,r.user_id,null,r.checkpoint_version,v_plan,true);
 if v_version is null then raise check_violation using message='INVICTA_CHECKPOINT_UNVERIFIED'; end if;
 update public.invicta_candidate_jobs set state=case when v_success then 'staged' else 'refunded' end,
   result=case when v_success then p_payload else null end,refund_receipt_id=v_refund,updated_at=statement_timestamp() where run_id=j.run_id;
 insert into public.studio_run_events(run_id,step_id,event_type,level,message,payload)
   values(r.id,s.id,case when v_success then 'step.verified' else 'step.failed' end,
     case when v_success then 'info' else 'warning' end,case when v_success then 'Owned candidate branch read back; tests and deployment not verified' else 'Candidate not staged; credits returned' end,
     case when v_success then p_payload else jsonb_build_object('refund_receipt_id',v_refund) end);
 return jsonb_build_object('ok',true,'refund_receipt_id',v_refund);
end;
$$;
revoke all on function public.admit_invicta_candidate_v1(uuid,uuid,text,text,text,text,text) from public,anon,authenticated;
revoke all on function public.transition_invicta_candidate_v1(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.admit_invicta_candidate_v1(uuid,uuid,text,text,text,text,text) to service_role;
grant execute on function public.transition_invicta_candidate_v1(uuid,uuid,text,jsonb) to service_role;
