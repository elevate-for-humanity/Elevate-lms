-- Invicta platform-workspace jobs (Dec 27, 2026 — owner ruling executed).
--
-- Elizabeth's ruling: Invicta is usable WITHOUT connecting GitHub or
-- Supabase; a connection is an optional plug-in, never a gate. Until now
-- every general studio job required the customer's own connected
-- repository + project (admit_invicta_general_job_v1), so a customer who
-- had not connected could not run even a basic job — the job was parked
-- "waiting for connection" and never executed.
--
-- This migration adds the platform lane beside the general lane, with
-- the same shape and the same fences:
--   * invicta_platform_jobs — the lane ledger (mirrors
--     invicta_general_jobs). It holds blob identities (content digests)
--     and immutable receipts only; file content lives in the private
--     'invicta-workspaces' storage bucket, never in this table.
--   * admit_invicta_platform_job_v1 — atomic admission: entitlement and
--     parallel-session capacity read from the subscription itself, the
--     flat studio_job credit charged through the credit ledger, the
--     plan graph created with invicta_execution_kind='platform_job'.
--     NO workspace row is consulted: the Invicta-provided workspace is
--     the execution target. Parked waiting jobs hold no session, so
--     they do not consume parallel-session capacity here.
--   * transition_invicta_platform_job_v1 — the lane's state machine
--     (begin_inference / record_plan / staged / refund / fail) with the
--     general lane's validation discipline. 'staged' also records the
--     delivery on the run row itself (result + preview_url), so the
--     customer's Studio shows the built files and the page opens.
--
-- The general lane is untouched: a customer whose workspace IS ready
-- keeps running in their own repository exactly as before.

insert into storage.buckets (id, name, public)
values ('invicta-workspaces', 'invicta-workspaces', false)
on conflict (id) do nothing;

create table if not exists public.invicta_platform_jobs (
  run_id uuid primary key,
  owner_id uuid not null,
  request_id uuid not null,
  scope jsonb not null,
  goal text not null,
  model_id text not null,
  intensity text not null,
  credit_receipt_id uuid not null,
  credit_cost integer not null,
  state text not null default 'reserved',
  dispatch_id uuid,
  model_receipt jsonb,
  checkpoint jsonb,
  result jsonb,
  refund_receipt_id uuid,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  unique (owner_id, request_id)
);

alter table public.invicta_platform_jobs enable row level security;

create or replace function public.admit_invicta_platform_job_v1(p_user_id uuid, p_request_id uuid, p_goal text, p_model text, p_intensity text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  j public.invicta_platform_jobs%rowtype;
  v_admin boolean;
  v_limit integer;
  v_cost integer;
  v_balance integer;
  v_ledger uuid;
  v_graph jsonb;
  v_plan jsonb;
  v_scope jsonb;
  v_plan_id text:='invicta-platform:'||p_request_id::text;
  v_version integer;
begin
  if p_user_id is null or p_request_id is null or p_goal is null or length(trim(p_goal))=0 or octet_length(p_goal)>4000
    or p_model not in ('elevate','gemini-flash','openai-gpt-4-1-mini','cloudflare-llama-3-3-70b','cloudflare-llama-3-1-8b')
    or p_intensity not in ('light','standard','deep')
    or p_model is null or p_intensity is null then raise check_violation using message='INVICTA_PLATFORM_INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended('invicta:'||p_user_id::text,0));
  select * into j from public.invicta_platform_jobs where owner_id=p_user_id and request_id=p_request_id;
  if found then
    if j.goal is distinct from p_goal or j.model_id is distinct from p_model or j.intensity is distinct from p_intensity
      then raise check_violation using message='INVICTA_IDEMPOTENCY_COLLISION'; end if;
    return jsonb_build_object('status','accepted','run_id',j.run_id,'credit_receipt_id',j.credit_receipt_id,
      'credit_cost',j.credit_cost,'scope',j.scope,'state',j.state,'duplicate',true);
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
    -- A job parked waiting for a workspace connection holds no session
    -- and consumes no capacity; only live runs count.
    if (select count(*) from public.studio_runs where user_id=p_user_id and status not in ('completed','failed','canceled')
      and not (status='blocked' and context->'invicta_waiting' is not null))>=v_limit
      then return jsonb_build_object('status','capacity'); end if;
  end if;
  -- External (non-owned) models dispatch under the paid-inference
  -- governor; seed the customer's own Invicta scope policy inside the
  -- admission transaction, exactly as the general lane does, so a
  -- selected external model is never admitted against an
  -- unconfigured budget. An existing policy is never overwritten.
  if p_model<>'elevate' then
    insert into public.paid_inference_policies(
      tenant_id, enabled, paused, daily_limit_micros, monthly_limit_micros,
      per_request_limit_micros, max_active_requests,
      approval_threshold_micros, currency, scope_key
    ) values (
      null, true, false, 2000000, 20000000,
      250000, 3, 250000, 'USD', 'invicta:'||p_user_id::text
    )
    on conflict (scope_key) do nothing;
  end if;
  -- Flat studio_job rate from the credit policy; the target workspace
  -- (the customer's own repository vs the Invicta-provided workspace)
  -- never changes the price of a standard studio job.
  v_cost:=case when v_admin then 0 else 2 end;
  select balance into v_balance from public.user_app_credit_wallets where user_id=p_user_id and app_slug='invicta' for update;
  if v_cost>0 and (v_balance is null or v_balance<v_cost) then return jsonb_build_object('status','insufficient_credits'); end if;
  v_scope:=jsonb_build_object('workspace','invicta_platform','user_id',p_user_id);
  v_plan:=jsonb_build_object('id',v_plan_id,'goal',p_goal,'status','pending','created_at',statement_timestamp(),
    'steps',jsonb_build_array(
      jsonb_build_object('id','plan','order',1,'status','pending','title','Plan the job',
        'runner','invicta-customer-platform','command','Plan the goal into a bounded set of complete file writes'),
      jsonb_build_object('id','build','order',2,'status','pending','title','Write the files to your Invicta workspace',
        'runner','invicta-customer-platform','command','Write the planned files into the Invicta-provided workspace for this job'),
      jsonb_build_object('id','verify','order',3,'status','pending','title','Verify the files by readback',
        'runner','invicta-customer-platform','command','Read every written file back from the workspace and verify its content digest')));
  v_graph:=public.ensure_studio_plan_graph_v1(jsonb_build_object('user_id',p_user_id,
    'context',jsonb_build_object('plan_id',v_plan_id,'invicta_execution_kind','platform_job','invicta_scope',v_scope),
    'command',p_goal,'goal',p_goal,'idempotency_key','plan:'||v_plan_id),
    jsonb_build_array(
      jsonb_build_object('ordinal',1,'name','Plan the job','specialist','invicta-customer-platform',
        'status','pending','required',true,'input',jsonb_build_object('plan_step_id','plan'),
        'output','{}'::jsonb,'evidence','[]'::jsonb,'max_attempts',1),
      jsonb_build_object('ordinal',2,'name','Write the files to your Invicta workspace','specialist','invicta-customer-platform',
        'status','pending','required',true,'input',jsonb_build_object('plan_step_id','build'),
        'output','{}'::jsonb,'evidence','[]'::jsonb,'max_attempts',1),
      jsonb_build_object('ordinal',3,'name','Verify the files by readback','specialist','invicta-customer-platform',
        'status','pending','required',true,'input',jsonb_build_object('plan_step_id','verify'),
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
      jsonb_build_object('invicta_run_id',v_graph->>'id','model',p_model,'intensity',p_intensity,'reservation',true,'lane','platform_job'))
    returning id into v_ledger;
  insert into public.invicta_platform_jobs(run_id,owner_id,request_id,scope,goal,model_id,intensity,credit_receipt_id,credit_cost)
    values((v_graph->>'id')::uuid,p_user_id,p_request_id,v_scope,p_goal,p_model,p_intensity,v_ledger,v_cost);
  insert into public.studio_run_events(run_id,event_type,level,message,payload)
    values((v_graph->>'id')::uuid,'invicta.job.submitted','info','Customer platform job reserved; runs in the Invicta-provided workspace, no external connection required',
      jsonb_build_object('job_kind','studio','operation','platform_job','credit_cost',v_cost,'model',p_model,'intensity',p_intensity,
        'target_workspace','invicta_platform'));
  return jsonb_build_object('status','accepted','run_id',v_graph->>'id','credit_receipt_id',v_ledger,
    'credit_cost',v_cost,'scope',v_scope,'state','reserved','duplicate',false);
end;
$function$;

create or replace function public.transition_invicta_platform_job_v1(p_run_id uuid, p_owner_id uuid, p_action text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 j public.invicta_platform_jobs%rowtype;
 r public.studio_runs%rowtype;
 v_plan jsonb;
 v_provider text;
 v_model text;
 v_max integer;
 v_balance integer;
 v_refund uuid;
 v_version integer;
 v_terminal text := null;
 v_reason text := null;
 v_step_id uuid;
begin
 select * into j from public.invicta_platform_jobs where run_id=p_run_id and owner_id=p_owner_id for update;
 if not found then return null; end if;
 if not exists(select 1 from public.user_app_credit_ledger c where c.id=j.credit_receipt_id and c.user_id=j.owner_id
    and c.app_slug='invicta' and c.credits_delta=-j.credit_cost and c.metadata->>'invicta_run_id'=j.run_id::text) then return null; end if;
 v_provider:=case j.model_id when 'elevate' then 'elevate' when 'gemini-flash' then 'gemini' when 'cloudflare-llama-3-3-70b' then 'cloudflare' when 'cloudflare-llama-3-1-8b' then 'cloudflare' else 'openai' end;
 v_model:=case j.model_id when 'elevate' then 'elevate-admin-runtime' when 'gemini-flash' then 'gemini-3.8-flash' when 'cloudflare-llama-3-3-70b' then '@cf/meta/llama-3.3-70b-instruct-fp8-fast' when 'cloudflare-llama-3-1-8b' then '@cf/meta/llama-3.1-8b-instruct-fp8-fast' else 'gpt-4.1-mini' end;
 v_max:=case j.intensity when 'light' then 2048 when 'standard' then 6144 else 12288 end;

 if p_action='begin_inference' then
   if j.state<>'reserved' then return null; end if;
   update public.invicta_platform_jobs set state='planning',dispatch_id=gen_random_uuid(),updated_at=statement_timestamp()
     where run_id=j.run_id returning dispatch_id into j.dispatch_id;
   return jsonb_build_object('dispatch_id',j.dispatch_id);
 elsif p_action='record_plan' then
   if jsonb_typeof(p_payload) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_payload) k where k not in ('runId','ownerId','workspace','files','inference','creditReceiptId'))
     or j.state<>'planning' or j.model_receipt is not null
     or p_payload->>'runId' is distinct from j.run_id::text or p_payload->>'ownerId' is distinct from j.owner_id::text
     or p_payload->>'workspace' is distinct from 'invicta_platform'
     or p_payload->>'creditReceiptId' is distinct from j.credit_receipt_id::text
     or p_payload->'inference'->>'dispatchId' is distinct from j.dispatch_id::text
     or p_payload->'inference'->>'provider' is distinct from v_provider or p_payload->'inference'->>'model' is distinct from v_model
     or coalesce((p_payload->'inference'->>'promptTokens')::integer,0)<1 or coalesce((p_payload->'inference'->>'completionTokens')::integer,0) not between 1 and v_max
     or coalesce((p_payload->'inference'->>'totalTokens')::integer,0)<(p_payload->'inference'->>'promptTokens')::integer+(p_payload->'inference'->>'completionTokens')::integer
     or jsonb_typeof(p_payload->'files') is distinct from 'array' or jsonb_array_length(p_payload->'files') not between 1 and 12
     or (select count(distinct f->>'path') from jsonb_array_elements(p_payload->'files') f) <> jsonb_array_length(p_payload->'files')
     or exists(select 1 from jsonb_array_elements(p_payload->'files') f where
       jsonb_typeof(f) is distinct from 'object'
       or exists(select 1 from jsonb_object_keys(f) k where k not in ('path','action','contentDigest','bytes'))
       or coalesce(f->>'path','') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]*\.(ts|tsx|js|jsx|css|scss|html|md|json|txt)$'
       or length(f->>'path')>240 or f->>'path' ~ '(^|/)\.' or f->>'path' ~ '//'
       or f->>'path' ~* '(^|/)(node_modules|vendor|\.github)(/|$)'
       or f->>'path' ~* '(^|/)(env|auth|config|credential|secrets?|token|middleware)([./_-]|$)'
       or f->>'action' is distinct from 'create'
       or coalesce(f->>'contentDigest','') !~ '^[a-f0-9]{64}$'
       or coalesce((f->>'bytes')::integer,0) not between 1 and 60000)
     or p_payload ? 'source' or p_payload ? 'content' then return null; end if;
   if v_provider<>'elevate' and not exists(select 1 from public.paid_inference_requests p where p.id::text=p_payload->'inference'->>'billingRequestId'
      and p.actor_id=j.owner_id and p.run_id=j.run_id and p.scope_key='invicta:'||j.owner_id::text
      and p.provider=v_provider and p.model=v_model and p.status='completed') then return null; end if;
   update public.invicta_platform_jobs set model_receipt=p_payload->'inference',checkpoint=p_payload,state='planned',updated_at=statement_timestamp() where run_id=j.run_id;
   return jsonb_build_object('ok',true);
 elsif p_action='staged' then
   if j.state='staged' then return case when p_payload=j.result then jsonb_build_object('ok',true) else null end; end if;
   if jsonb_typeof(p_payload) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_payload) k where k not in ('runId','workspace','files','previewFile','provider','model','creditReceiptId','status','testsVerified','deploymentVerified'))
     or j.state<>'planned' or j.checkpoint is null
     or p_payload->>'runId' is distinct from j.run_id::text or p_payload->>'workspace' is distinct from 'invicta_platform'
     or p_payload->>'creditReceiptId' is distinct from j.credit_receipt_id::text
     or p_payload->>'provider' is distinct from v_provider or p_payload->>'model' is distinct from v_model
     or p_payload->>'status' is distinct from 'platform_staged'
     or p_payload->>'testsVerified' is distinct from 'false' or p_payload->>'deploymentVerified' is distinct from 'false'
     or coalesce(p_payload->>'previewFile','') not in (select f->>'path' from jsonb_array_elements(j.checkpoint->'files') f)
     or jsonb_typeof(p_payload->'files') is distinct from 'array'
     or jsonb_array_length(p_payload->'files') <> jsonb_array_length(j.checkpoint->'files')
     or exists(select 1 from jsonb_array_elements(p_payload->'files') pf where
       jsonb_typeof(pf) is distinct from 'object'
       or exists(select 1 from jsonb_object_keys(pf) k where k not in ('path','contentDigest'))
       or not exists(select 1 from jsonb_array_elements(j.checkpoint->'files') cf
         where cf->>'path'=pf->>'path' and cf->>'contentDigest'=pf->>'contentDigest')) then return null; end if;
   v_terminal:='staged';
 elsif p_action='refund' then
   if j.state='refunded' then return jsonb_build_object('ok',true,'refund_receipt_id',j.refund_receipt_id); end if;
   if not ((j.state='reserved' and p_payload->>'dispatchId' is null)
     or (j.state='planning' and p_payload->>'dispatchId' is not distinct from j.dispatch_id::text)) then return null; end if;
   if j.credit_cost>0 then
     update public.user_app_credit_wallets set balance=balance+j.credit_cost,lifetime_used=lifetime_used-j.credit_cost,updated_at=statement_timestamp()
       where user_id=j.owner_id and app_slug='invicta' and lifetime_used>=j.credit_cost returning balance into v_balance;
     if not found then raise check_violation using message='INVICTA_CREDIT_REFUND_UNVERIFIED'; end if;
   else
     select balance into v_balance from public.user_app_credit_wallets where user_id=j.owner_id and app_slug='invicta';
   end if;
   insert into public.user_app_credit_ledger(user_id,app_slug,operation,credits_delta,balance_after,source,metadata)
     values(j.owner_id,'invicta','studio_job_refund',j.credit_cost,coalesce(v_balance,0),'refund',
       jsonb_build_object('invicta_run_id',j.run_id,'original_receipt',j.credit_receipt_id,'lane','platform_job')) returning id into v_refund;
   v_terminal:='refunded';
 elsif p_action='fail' then
   if j.state='failed' then return case when p_payload->>'reason' is not distinct from j.result->>'reason' then jsonb_build_object('ok',true) else null end; end if;
   if j.state not in ('planning','planned')
     or jsonb_typeof(p_payload) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_payload) k where k not in ('reason'))
     or coalesce(p_payload->>'reason','') !~ '^INVICTA_[A-Z0-9_]{1,70}$' then return null; end if;
   v_reason:=p_payload->>'reason';
   v_terminal:='failed';
 else return null;
 end if;
 select * into r from public.studio_runs where id=j.run_id and user_id=j.owner_id for update;
 if not found or r.context->>'invicta_execution_kind' is distinct from 'platform_job' then raise check_violation using message='INVICTA_RUN_SCOPE_MISMATCH'; end if;
 if not exists(select 1 from public.studio_run_steps where run_id=r.id and input->>'plan_step_id' in ('plan','build','verify')) then raise check_violation using message='INVICTA_STEP_MISSING'; end if;
 select coalesce(content,value)::jsonb into v_plan from public.ai_memory where scope='plan' and key=r.idempotency_key
   and user_id=j.owner_id and tenant_id is null and agent_id is null;
 if v_plan is null then raise check_violation using message='INVICTA_CHECKPOINT_MISSING'; end if;
 v_plan:=jsonb_set(jsonb_set(jsonb_set(jsonb_set(v_plan,'{status}',to_jsonb(case when v_terminal='staged' then 'done' else 'failed' end)),
   '{steps,0,status}',to_jsonb(case when v_terminal='staged' then 'done' else 'failed' end)),
   '{steps,1,status}',to_jsonb(case when v_terminal='staged' then 'done' else 'failed' end)),
   '{steps,2,status}',to_jsonb(case when v_terminal='staged' then 'done' else 'failed' end));
 if v_terminal='staged' then
   update public.studio_run_steps set status='verified',completed_at=statement_timestamp(),updated_at=statement_timestamp(),
     output=case input->>'plan_step_id' when 'plan' then j.checkpoint
       when 'build' then jsonb_build_object('workspace','invicta_platform','files',j.checkpoint->'files')
       else p_payload end,
     evidence=jsonb_build_array(p_payload)
     where run_id=r.id and input->>'plan_step_id' in ('plan','build','verify');
   update public.studio_runs set result=p_payload,
     preview_url='/api/apps/invicta/jobs/'||r.id::text||'/preview'
     where id=r.id;
 elsif v_terminal='refunded' then
   update public.studio_run_steps set status='failed',completed_at=statement_timestamp(),updated_at=statement_timestamp(),
     output=jsonb_build_object('refunded',true,'credit_receipt_id',v_refund),
     error=jsonb_build_object('message','Platform job was not built; credits returned')
     where run_id=r.id and input->>'plan_step_id' in ('plan','build','verify');
 else
   update public.studio_run_steps set status='failed',completed_at=statement_timestamp(),updated_at=statement_timestamp(),
     output=jsonb_build_object('failed',true,'reason',v_reason,'refunded',false),
     error=jsonb_build_object('message',v_reason)
     where run_id=r.id and input->>'plan_step_id' in ('plan','build','verify');
 end if;
 v_version:=public.project_studio_plan_checkpoint_v1(r.id,r.user_id,null,r.checkpoint_version,v_plan,true);
 if v_version is null then raise check_violation using message='INVICTA_CHECKPOINT_UNVERIFIED'; end if;
 update public.invicta_platform_jobs set state=v_terminal,
   result=case when v_terminal='staged' then p_payload
     when v_terminal='failed' then jsonb_build_object('failed',true,'reason',v_reason,'refunded',false) else j.result end,
   refund_receipt_id=coalesce(v_refund,j.refund_receipt_id),updated_at=statement_timestamp() where run_id=j.run_id;
 select id into v_step_id from public.studio_run_steps where run_id=r.id
   and input->>'plan_step_id'=case when v_terminal='staged' then 'verify' else 'plan' end;
 insert into public.studio_run_events(run_id,step_id,event_type,level,message,payload)
   values(r.id,v_step_id,case when v_terminal='staged' then 'step.verified' else 'step.failed' end,
     case when v_terminal='staged' then 'info' else 'warning' end,
     case when v_terminal='staged' then 'Platform job built in the Invicta-provided workspace; every file verified by readback; tests and deployment not verified'
       when v_terminal='refunded' then 'Platform job not built; credits returned'
       else 'Platform job failed: '||v_reason end,
     case when v_terminal='staged' then p_payload
       when v_terminal='refunded' then jsonb_build_object('refund_receipt_id',v_refund)
       else jsonb_build_object('reason',v_reason,'refunded',false) end);
 return jsonb_build_object('ok',true,'refund_receipt_id',v_refund);
end;
$function$;
