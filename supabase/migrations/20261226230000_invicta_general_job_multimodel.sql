-- Invicta general customer job lane — multi-model admission (Dec 26, 2026).
--
-- The general lane launched (20261226220000) with the owned Elevate
-- engine as the only admissible model in code, even though the lane's
-- own SQL already carried the Gemini/OpenAI provider mapping. This
-- migration completes the multi-model lane at the database end:
--
--   1. admit_invicta_general_job_v1 accepts the full catalog model set
--      (adding the two Cloudflare Workers AI profiles) and, for any
--      non-owned model, seeds the customer's own paid-inference scope
--      policy ('invicta:'||user) inside the admission transaction —
--      the governor denies scopes without a policy, so without this
--      seed an admitted external job could only fail at dispatch.
--      The seed never overwrites an existing policy.
--   2. transition_invicta_general_job_v1 maps the two Cloudflare
--      catalog ids to their provider and concrete Workers AI model
--      names (lib/invicta/model-catalog.ts), so plan/staged receipts
--      verify against the same route the adapter dispatches.
--
-- Both function bodies are the 20261226220000 bodies with only those
-- deltas. The price is unchanged: the credit policy's flat studio_job
-- rate (2 credits; 0 for admins), which equals the catalog's standard
-- studio rate for every admissible model except the 8B profile — the
-- catalog's per-model/intensity differentials remain proposals
-- pending the owner's pricing ruling and are NOT enacted here.
--
create or replace function public.admit_invicta_general_job_v1(
  p_user_id uuid,p_request_id uuid,p_goal text,p_model text,p_intensity text
) returns jsonb language plpgsql set search_path='' as $$
declare
  w public.invicta_customer_workspaces%rowtype;
  j public.invicta_general_jobs%rowtype;
  v_admin boolean;
  v_limit integer;
  v_cost integer;
  v_balance integer;
  v_ledger uuid;
  v_graph jsonb;
  v_plan jsonb;
  v_scope jsonb;
  v_plan_id text:='invicta-general:'||p_request_id::text;
  v_version integer;
begin
  if p_user_id is null or p_request_id is null or p_goal is null or length(trim(p_goal))=0 or octet_length(p_goal)>4000
    or p_model not in ('elevate','gemini-flash','openai-gpt-4-1-mini','cloudflare-llama-3-3-70b','cloudflare-llama-3-1-8b')
    or p_intensity not in ('light','standard','deep')
    or p_model is null or p_intensity is null then raise check_violation using message='INVICTA_GENERAL_INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended('invicta:'||p_user_id::text,0));
  select * into j from public.invicta_general_jobs where owner_id=p_user_id and request_id=p_request_id;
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
    if (select count(*) from public.studio_runs where user_id=p_user_id and status not in ('completed','failed','canceled'))>=v_limit
      then return jsonb_build_object('status','capacity'); end if;
  end if;
  select * into w from public.invicta_customer_workspaces where user_id=p_user_id for share;
  if not found or w.status<>'ready' or not w.github_connected or not w.supabase_connected
    or w.github_repo_full_name is null or w.supabase_project_ref is null
    then return jsonb_build_object('status','workspace_not_ready'); end if;
  -- External (non-owned) models dispatch under the paid-inference
  -- governor, which denies any scope that holds no policy. Seed the
  -- customer's own Invicta scope policy here, inside the admission
  -- transaction, so a selected external model is never admitted
  -- against an unconfigured budget. Bounded limits, and an existing
  -- (operator-authored) policy is never overwritten — the platform's
  -- canonical-route self-seed precedent (20261207112200). The
  -- per-request cap sits above the catalog's largest modeled job cost
  -- (deep intensity, ~$0.11) and the approval threshold equals it, so
  -- an in-budget job is approved without a human in the loop while
  -- anything larger is refused by the governor, never silently run.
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
  -- Flat studio_job rate from the credit policy; intensity changes the
  -- model budget, never the price of a standard studio job.
  v_cost:=case when v_admin then 0 else 2 end;
  select balance into v_balance from public.user_app_credit_wallets where user_id=p_user_id and app_slug='invicta' for update;
  if v_cost>0 and (v_balance is null or v_balance<v_cost) then return jsonb_build_object('status','insufficient_credits'); end if;
  v_scope:=jsonb_build_object('workspace_id',w.id,'user_id',p_user_id,'repo',w.github_repo_full_name,'project_ref',w.supabase_project_ref);
  v_plan:=jsonb_build_object('id',v_plan_id,'goal',p_goal,'status','pending','created_at',statement_timestamp(),
    'steps',jsonb_build_array(
      jsonb_build_object('id','plan','order',1,'status','pending','title','Plan the job',
        'runner','invicta-customer-general','command','Plan the goal into a bounded set of complete file writes'),
      jsonb_build_object('id','build','order',2,'status','pending','title','Write the files to a staged branch',
        'runner','invicta-customer-general','command','Stage the planned files on a run-specific branch in the customer repository'),
      jsonb_build_object('id','verify','order',3,'status','pending','title','Verify the staged files by readback',
        'runner','invicta-customer-general','command','Read every staged file back from the branch commit and verify its immutable blob identity')));
  v_graph:=public.ensure_studio_plan_graph_v1(jsonb_build_object('user_id',p_user_id,
    'context',jsonb_build_object('plan_id',v_plan_id,'invicta_execution_kind','general_job','invicta_scope',v_scope),
    'command',p_goal,'goal',p_goal,'idempotency_key','plan:'||v_plan_id),
    jsonb_build_array(
      jsonb_build_object('ordinal',1,'name','Plan the job','specialist','invicta-customer-general',
        'status','pending','required',true,'input',jsonb_build_object('plan_step_id','plan'),
        'output','{}'::jsonb,'evidence','[]'::jsonb,'max_attempts',1),
      jsonb_build_object('ordinal',2,'name','Write the files to a staged branch','specialist','invicta-customer-general',
        'status','pending','required',true,'input',jsonb_build_object('plan_step_id','build'),
        'output','{}'::jsonb,'evidence','[]'::jsonb,'max_attempts',1),
      jsonb_build_object('ordinal',3,'name','Verify the staged files by readback','specialist','invicta-customer-general',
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
      jsonb_build_object('invicta_run_id',v_graph->>'id','model',p_model,'intensity',p_intensity,'reservation',true,'lane','general_job'))
    returning id into v_ledger;
  insert into public.invicta_general_jobs(run_id,owner_id,request_id,scope,goal,model_id,intensity,credit_receipt_id,credit_cost)
    values((v_graph->>'id')::uuid,p_user_id,p_request_id,v_scope,p_goal,p_model,p_intensity,v_ledger,v_cost);
  insert into public.studio_run_events(run_id,event_type,level,message,payload)
    values((v_graph->>'id')::uuid,'invicta.job.submitted','info','Customer general job reserved; staged branch only, no merge or deployment claimed',
      jsonb_build_object('job_kind','studio','operation','general_job','credit_cost',v_cost,'model',p_model,'intensity',p_intensity,
        'target_repo',w.github_repo_full_name,'target_supabase_ref',w.supabase_project_ref));
  return jsonb_build_object('status','accepted','run_id',v_graph->>'id','credit_receipt_id',v_ledger,
    'credit_cost',v_cost,'scope',v_scope,'state','reserved','duplicate',false);
end;
$$;

create or replace function public.transition_invicta_general_job_v1(p_run_id uuid,p_owner_id uuid,p_action text,p_payload jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare
 j public.invicta_general_jobs%rowtype;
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
 select * into j from public.invicta_general_jobs where run_id=p_run_id and owner_id=p_owner_id for update;
 if not found then return null; end if;
 if not exists(select 1 from public.user_app_credit_ledger c where c.id=j.credit_receipt_id and c.user_id=j.owner_id
    and c.app_slug='invicta' and c.credits_delta=-j.credit_cost and c.metadata->>'invicta_run_id'=j.run_id::text) then return null; end if;
 v_provider:=case j.model_id when 'elevate' then 'elevate' when 'gemini-flash' then 'gemini' when 'cloudflare-llama-3-3-70b' then 'cloudflare' when 'cloudflare-llama-3-1-8b' then 'cloudflare' else 'openai' end;
 v_model:=case j.model_id when 'elevate' then 'elevate-admin-runtime' when 'gemini-flash' then 'gemini-3.8-flash' when 'cloudflare-llama-3-3-70b' then '@cf/meta/llama-3.3-70b-instruct-fp8-fast' when 'cloudflare-llama-3-1-8b' then '@cf/meta/llama-3.1-8b-instruct-fp8-fast' else 'gpt-4.1-mini' end;
 -- General-lane model budgets (completion tokens). A general job writes
 -- whole files, so its budgets exceed the single-file candidate budgets;
 -- the credit price does not change with intensity.
 v_max:=case j.intensity when 'light' then 2048 when 'standard' then 6144 else 12288 end;

 if p_action='begin_inference' then
   if j.state<>'reserved' or not exists(select 1 from public.invicta_customer_workspaces w where w.user_id=j.owner_id and w.status='ready'
     and w.github_connected and w.supabase_connected and w.id::text=j.scope->>'workspace_id'
     and w.github_repo_full_name=j.scope->>'repo' and w.supabase_project_ref=j.scope->>'project_ref') then return null; end if;
   update public.invicta_general_jobs set state='planning',dispatch_id=gen_random_uuid(),updated_at=statement_timestamp()
     where run_id=j.run_id returning dispatch_id into j.dispatch_id;
   return jsonb_build_object('dispatch_id',j.dispatch_id);
 elsif p_action='record_plan' then
   if jsonb_typeof(p_payload) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_payload) k where k not in ('runId','ownerId','repo','projectRef','baseSha','branch','files','inference','creditReceiptId'))
     or j.state<>'planning' or j.model_receipt is not null
     or p_payload->>'runId' is distinct from j.run_id::text or p_payload->>'ownerId' is distinct from j.owner_id::text
     or p_payload->>'repo' is distinct from j.scope->>'repo' or p_payload->>'projectRef' is distinct from j.scope->>'project_ref'
     or p_payload->>'creditReceiptId' is distinct from j.credit_receipt_id::text
     or coalesce(p_payload->>'baseSha','') !~ '^[a-f0-9]{40}$'
     or p_payload->>'branch' is distinct from 'invicta/job-'||j.run_id::text
     or p_payload->'inference'->>'dispatchId' is distinct from j.dispatch_id::text
     or p_payload->'inference'->>'provider' is distinct from v_provider or p_payload->'inference'->>'model' is distinct from v_model
     or coalesce((p_payload->'inference'->>'promptTokens')::integer,0)<1 or coalesce((p_payload->'inference'->>'completionTokens')::integer,0) not between 1 and v_max
     or coalesce((p_payload->'inference'->>'totalTokens')::integer,0)<(p_payload->'inference'->>'promptTokens')::integer+(p_payload->'inference'->>'completionTokens')::integer
     or jsonb_typeof(p_payload->'files') is distinct from 'array' or jsonb_array_length(p_payload->'files') not between 1 and 12
     or (select count(distinct f->>'path') from jsonb_array_elements(p_payload->'files') f) <> jsonb_array_length(p_payload->'files')
     or exists(select 1 from jsonb_array_elements(p_payload->'files') f where
       jsonb_typeof(f) is distinct from 'object'
       or exists(select 1 from jsonb_object_keys(f) k where k not in ('path','action','originalBlobSha','newBlobSha','contentDigest'))
       or coalesce(f->>'path','') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]*\.(ts|tsx|js|jsx|css|scss|html|md|json|txt)$'
       or length(f->>'path')>240 or f->>'path' ~ '(^|/)\.' or f->>'path' ~ '//'
       or f->>'path' ~* '(^|/)(node_modules|vendor|\.github)(/|$)'
       or f->>'path' ~* '(^|/)(env|auth|config|credential|secrets?|token|middleware)([./_-]|$)'
       or f->>'action' not in ('create','modify')
       or (f->>'action'='modify' and coalesce(f->>'originalBlobSha','') !~ '^[a-f0-9]{40}$')
       or (f->>'action'='create' and f->'originalBlobSha' is distinct from 'null'::jsonb)
       or coalesce(f->>'newBlobSha','') !~ '^[a-f0-9]{40}$'
       or coalesce(f->>'contentDigest','') !~ '^[a-f0-9]{64}$')
     or p_payload ? 'source' or p_payload ? 'content' then return null; end if;
   if v_provider<>'elevate' and not exists(select 1 from public.paid_inference_requests p where p.id::text=p_payload->'inference'->>'billingRequestId'
      and p.actor_id=j.owner_id and p.run_id=j.run_id and p.scope_key='invicta:'||j.owner_id::text
      and p.provider=v_provider and p.model=v_model and p.status='completed') then return null; end if;
   update public.invicta_general_jobs set model_receipt=p_payload->'inference',checkpoint=p_payload,state='planned',updated_at=statement_timestamp() where run_id=j.run_id;
   return jsonb_build_object('ok',true);
 elsif p_action='staged' then
   if j.state='staged' then return case when p_payload=j.result then jsonb_build_object('ok',true) else null end; end if;
   if jsonb_typeof(p_payload) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_payload) k where k not in ('runId','repo','projectRef','branch','commit','baseSha','files','provider','model','creditReceiptId','status','testsVerified','deploymentVerified','readyToMerge'))
     or j.state<>'planned' or j.checkpoint is null
     or p_payload->>'runId' is distinct from j.run_id::text or p_payload->>'repo' is distinct from j.scope->>'repo'
     or p_payload->>'projectRef' is distinct from j.scope->>'project_ref'
     or p_payload->>'branch' is distinct from j.checkpoint->>'branch' or p_payload->>'baseSha' is distinct from j.checkpoint->>'baseSha'
     or p_payload->>'creditReceiptId' is distinct from j.credit_receipt_id::text
     or p_payload->>'provider' is distinct from v_provider or p_payload->>'model' is distinct from v_model
     or coalesce(p_payload->>'commit','') !~ '^[a-f0-9]{40}$'
     or p_payload->>'status' is distinct from 'general_staged'
     or p_payload->>'testsVerified' is distinct from 'false' or p_payload->>'deploymentVerified' is distinct from 'false'
     or p_payload->>'readyToMerge' is distinct from 'false'
     or jsonb_typeof(p_payload->'files') is distinct from 'array'
     or jsonb_array_length(p_payload->'files') <> jsonb_array_length(j.checkpoint->'files')
     or exists(select 1 from jsonb_array_elements(p_payload->'files') pf where
       jsonb_typeof(pf) is distinct from 'object'
       or exists(select 1 from jsonb_object_keys(pf) k where k not in ('path','blobSha'))
       or not exists(select 1 from jsonb_array_elements(j.checkpoint->'files') cf
         where cf->>'path'=pf->>'path' and cf->>'newBlobSha'=pf->>'blobSha')) then return null; end if;
   v_terminal:='staged';
 elsif p_action='refund' then
   if j.state='refunded' then return jsonb_build_object('ok',true,'refund_receipt_id',j.refund_receipt_id); end if;
   -- Refund is provably safe only before a plan is recorded: publishing
   -- requires state 'planned', so in 'reserved'/'planning' no branch
   -- write can have started. The blobs a failed prepare leaves behind
   -- are unreferenced content-addressed objects, never a branch. The
   -- caller must own the one fenced dispatch (or none may exist yet).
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
       jsonb_build_object('invicta_run_id',j.run_id,'original_receipt',j.credit_receipt_id,'lane','general_job')) returning id into v_refund;
   v_terminal:='refunded';
 elsif p_action='fail' then
   if j.state='failed' then return case when p_payload->>'reason' is not distinct from j.result->>'reason' then jsonb_build_object('ok',true) else null end; end if;
   -- A failure after the plan was recorded may have staged a branch, so
   -- credits are never auto-returned here; the run ends truthfully
   -- failed with the reason recorded for reconciliation.
   if j.state not in ('planning','planned','reconcile')
     or jsonb_typeof(p_payload) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_payload) k where k not in ('reason'))
     or coalesce(p_payload->>'reason','') !~ '^INVICTA_[A-Z0-9_]{1,70}$' then return null; end if;
   v_reason:=p_payload->>'reason';
   v_terminal:='failed';
 else return null;
 end if;
 -- Final projection of the staged branch, the pre-plan refund, or the
 -- recorded failure onto the canonical Studio graph (all three steps).
 select * into r from public.studio_runs where id=j.run_id and user_id=j.owner_id for update;
 if not found or r.context->>'invicta_execution_kind' is distinct from 'general_job' then raise check_violation using message='INVICTA_RUN_SCOPE_MISMATCH'; end if;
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
       when 'build' then jsonb_build_object('branch',p_payload->>'branch','commit',p_payload->>'commit','baseSha',p_payload->>'baseSha')
       else p_payload end,
     evidence=case when input->>'plan_step_id'='verify' then jsonb_build_array(p_payload) else '[]'::jsonb end
     where run_id=r.id and input->>'plan_step_id' in ('plan','build','verify');
 elsif v_terminal='refunded' then
   update public.studio_run_steps set status='failed',completed_at=statement_timestamp(),updated_at=statement_timestamp(),
     output=jsonb_build_object('refunded',true,'credit_receipt_id',v_refund),
     error=jsonb_build_object('message','General job was not staged; credits returned')
     where run_id=r.id and input->>'plan_step_id' in ('plan','build','verify');
 else
   update public.studio_run_steps set status='failed',completed_at=statement_timestamp(),updated_at=statement_timestamp(),
     output=jsonb_build_object('failed',true,'reason',v_reason,'refunded',false),
     error=jsonb_build_object('message',v_reason)
     where run_id=r.id and input->>'plan_step_id' in ('plan','build','verify');
 end if;
 v_version:=public.project_studio_plan_checkpoint_v1(r.id,r.user_id,null,r.checkpoint_version,v_plan,true);
 if v_version is null then raise check_violation using message='INVICTA_CHECKPOINT_UNVERIFIED'; end if;
 update public.invicta_general_jobs set state=v_terminal,
   result=case when v_terminal='staged' then p_payload
     when v_terminal='failed' then jsonb_build_object('failed',true,'reason',v_reason,'refunded',false) else j.result end,
   refund_receipt_id=coalesce(v_refund,j.refund_receipt_id),updated_at=statement_timestamp() where run_id=j.run_id;
 select id into v_step_id from public.studio_run_steps where run_id=r.id
   and input->>'plan_step_id'=case when v_terminal='staged' then 'verify' else 'plan' end;
 insert into public.studio_run_events(run_id,step_id,event_type,level,message,payload)
   values(r.id,v_step_id,case when v_terminal='staged' then 'step.verified' else 'step.failed' end,
     case when v_terminal='staged' then 'info' else 'warning' end,
     case when v_terminal='staged' then 'General job staged on a branch in the customer repository; every staged file verified by readback; tests and deployment not verified'
       when v_terminal='refunded' then 'General job not staged; credits returned'
       else 'General job failed: '||v_reason end,
     case when v_terminal='staged' then p_payload
       when v_terminal='refunded' then jsonb_build_object('refund_receipt_id',v_refund)
       else jsonb_build_object('reason',v_reason,'refunded',false) end);
 return jsonb_build_object('ok',true,'refund_receipt_id',v_refund);
end;
$$;

revoke all on function public.admit_invicta_general_job_v1(uuid,uuid,text,text,text) from public,anon,authenticated;
revoke all on function public.transition_invicta_general_job_v1(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.admit_invicta_general_job_v1(uuid,uuid,text,text,text) to service_role;
grant execute on function public.transition_invicta_general_job_v1(uuid,uuid,text,jsonb) to service_role;
