-- Invicta staged/completed evidence fix (Dec 26, 2026).
--
-- Root cause, proven live Dec 26, 2026: the general-job and browser-job
-- transition functions project a successful job onto the canonical Studio
-- graph by marking all three plan steps 'verified' in one UPDATE, but
-- supplied evidence only for the 'verify' step, leaving '[]' for the
-- others. The studio_run_steps guard trigger
-- (enforce_studio_step_start) raises 'Studio step cannot be verified
-- without evidence' for any step set to 'verified' with an empty
-- evidence array, so every staged/completed projection raised, the
-- caller saw only a generic transition error, and every general job
-- settled failed after its plan was durably recorded (four of the
-- owner's jobs on Dec 26, 2026, all with checkpoints recorded and all
-- failing at this step). The candidate lane's settle supplies the
-- receipt as evidence for every step it verifies; this migration
-- brings both lanes to that same contract: the job's verified receipt
-- is the evidence for each step it closes. No state machine, validation
-- or credit behavior changes; function bodies are otherwise identical
-- to 20261226230000 (general) and 20261226240000 (browser).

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
     evidence=jsonb_build_array(p_payload)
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

revoke all on function public.transition_invicta_general_job_v1(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.transition_invicta_general_job_v1(uuid,uuid,text,jsonb) to service_role;

create or replace function public.transition_invicta_browser_job_v1(p_run_id uuid,p_owner_id uuid,p_action text,p_payload jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare
 j public.invicta_browser_jobs%rowtype;
 r public.studio_runs%rowtype;
 t public.ai_tasks%rowtype;
 v_plan jsonb;
 v_balance integer;
 v_refund uuid;
 v_version integer;
 v_terminal text := null;
 v_reason text := null;
 v_step_id uuid;
begin
 select * into j from public.invicta_browser_jobs where run_id=p_run_id and owner_id=p_owner_id for update;
 if not found then return null; end if;
 if not exists(select 1 from public.user_app_credit_ledger c where c.id=j.credit_receipt_id and c.user_id=j.owner_id
    and c.app_slug='invicta' and c.credits_delta=-j.credit_cost and c.metadata->>'invicta_run_id'=j.run_id::text) then return null; end if;

 if p_action='begin_execution' then
   if j.state<>'reserved' then return null; end if;
   update public.invicta_browser_jobs set state='executing',execution_id=gen_random_uuid(),updated_at=statement_timestamp()
     where run_id=j.run_id returning execution_id into j.execution_id;
   return jsonb_build_object('execution_id',j.execution_id);
 elsif p_action='bind_session' then
   -- Binding is the point of no refund: once a session and its bound
   -- task are recorded, page actions may run under this job. The task
   -- must be the run's own browser.execute task, owned by the
   -- customer, with the session id in its tool input (the same match
   -- the browser agent's rebind path requires).
   if j.state<>'executing' or p_payload->>'executionId' is distinct from j.execution_id::text
     or coalesce(p_payload->>'sessionId','')='' or length(p_payload->>'sessionId')>128
     or coalesce(p_payload->>'taskId','') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then return null; end if;
   select * into t from public.ai_tasks where id=(p_payload->>'taskId')::uuid and requested_by=j.owner_id
     and studio_run_id=j.run_id and tool_name='browser.execute'
     and tool_input->>'sessionId' is not distinct from p_payload->>'sessionId';
   if not found then return null; end if;
   if j.task_id is not null and j.task_id is distinct from t.id then return null; end if;
   update public.invicta_browser_jobs set session_id=p_payload->>'sessionId',task_id=t.id,updated_at=statement_timestamp()
     where run_id=j.run_id;
   return jsonb_build_object('ok',true);
 elsif p_action='record_progress' then
   if j.state<>'executing' or j.session_id is null or p_payload->>'executionId' is distinct from j.execution_id::text
     or jsonb_typeof(p_payload) is distinct from 'object'
     or exists(select 1 from jsonb_object_keys(p_payload) k where k not in ('executionId','steps','actionsExecuted','totalTokens','lastUrl'))
     or coalesce(p_payload->>'steps','') !~ '^[0-9]{1,3}$' or coalesce(p_payload->>'actionsExecuted','') !~ '^[0-9]{1,4}$'
     or coalesce(p_payload->>'totalTokens','') !~ '^[0-9]{1,9}$'
     or (p_payload->>'steps')::integer < coalesce((j.checkpoint->>'steps')::integer,0) then return null; end if;
   update public.invicta_browser_jobs set checkpoint=p_payload-'executionId',updated_at=statement_timestamp() where run_id=j.run_id;
   return jsonb_build_object('ok',true);
 elsif p_action='complete' then
   if j.state='completed' then return case when p_payload=j.result then jsonb_build_object('ok',true) else null end; end if;
   -- Verification reads the result from the bound task's own record:
   -- the payload must repeat exactly what ai_tasks already proves
   -- (terminal status, ok receipt, output text, step count, token
   -- total, provider, model). Anything else is not a completion.
   if j.state<>'executing' or j.task_id is null
     or jsonb_typeof(p_payload) is distinct from 'object'
     or exists(select 1 from jsonb_object_keys(p_payload) k where k not in ('runId','taskId','output','provider','model','steps','totalTokens','finalUrl','status','creditsRefunded'))
     or p_payload->>'runId' is distinct from j.run_id::text
     or p_payload->>'taskId' is distinct from j.task_id::text
     or p_payload->>'status' is distinct from 'browser_completed'
     or p_payload->>'creditsRefunded' is distinct from 'false'
     or coalesce(p_payload->>'output','')='' or octet_length(p_payload->>'output')>8000
     or coalesce(p_payload->>'provider','')='' or coalesce(p_payload->>'model','')=''
     or coalesce(p_payload->>'steps','') !~ '^[0-9]{1,3}$' or coalesce(p_payload->>'totalTokens','') !~ '^[0-9]{1,9}$'
     then return null; end if;
   select * into t from public.ai_tasks where id=j.task_id and requested_by=j.owner_id
     and studio_run_id=j.run_id and tool_name='browser.execute';
   if not found or t.status<>'completed'
     or t.result_json->>'ok' is distinct from 'true'
     or t.result_json->>'output' is distinct from p_payload->>'output'
     or t.result_json->>'provider' is distinct from p_payload->>'provider'
     or t.result_json->>'model' is distinct from p_payload->>'model'
     or coalesce(jsonb_array_length(t.result_json->'steps'),-1) <> (p_payload->>'steps')::integer
     or coalesce((t.result_json->'usage'->>'totalTokens')::integer,-1) <> (p_payload->>'totalTokens')::integer
     then return null; end if;
   v_terminal:='completed';
 elsif p_action='refund' then
   if j.state='refunded' then return jsonb_build_object('ok',true,'refund_receipt_id',j.refund_receipt_id); end if;
   -- Provably pre-execution only: either no execution fence was ever
   -- minted ('reserved'), or the fence is the caller's own and no
   -- browser session or task was ever bound — so no page action can
   -- have run under this job.
   if not ((j.state='reserved' and p_payload->>'executionId' is null)
     or (j.state='executing' and p_payload->>'executionId' is not distinct from j.execution_id::text
       and j.session_id is null and j.task_id is null)) then return null; end if;
   if j.credit_cost>0 then
     update public.user_app_credit_wallets set balance=balance+j.credit_cost,lifetime_used=lifetime_used-j.credit_cost,updated_at=statement_timestamp()
       where user_id=j.owner_id and app_slug='invicta' and lifetime_used>=j.credit_cost returning balance into v_balance;
     if not found then raise check_violation using message='INVICTA_CREDIT_REFUND_UNVERIFIED'; end if;
   else
     select balance into v_balance from public.user_app_credit_wallets where user_id=j.owner_id and app_slug='invicta';
   end if;
   insert into public.user_app_credit_ledger(user_id,app_slug,operation,credits_delta,balance_after,source,metadata)
     values(j.owner_id,'invicta','browser_job_refund',j.credit_cost,coalesce(v_balance,0),'refund',
       jsonb_build_object('invicta_run_id',j.run_id,'original_receipt',j.credit_receipt_id,'lane','browser_job')) returning id into v_refund;
   v_terminal:='refunded';
 elsif p_action='fail' then
   if j.state='failed' then return case when p_payload->>'reason' is not distinct from j.result->>'reason' then jsonb_build_object('ok',true) else null end; end if;
   -- A failure after execution began may already have run page
   -- actions, so credits are never auto-returned here; the run ends
   -- truthfully failed with the reason recorded for reconciliation.
   if j.state not in ('executing')
     or jsonb_typeof(p_payload) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_payload) k where k not in ('reason'))
     or coalesce(p_payload->>'reason','') !~ '^INVICTA_[A-Z0-9_]{1,70}$' then return null; end if;
   v_reason:=p_payload->>'reason';
   v_terminal:='failed';
 else return null;
 end if;
 -- Final projection of the verified completion, the pre-execution
 -- refund, or the recorded failure onto the canonical Studio graph
 -- (all three steps).
 select * into r from public.studio_runs where id=j.run_id and user_id=j.owner_id for update;
 if not found or r.context->>'invicta_execution_kind' is distinct from 'browser_job' then raise check_violation using message='INVICTA_RUN_SCOPE_MISMATCH'; end if;
 if not exists(select 1 from public.studio_run_steps where run_id=r.id and input->>'plan_step_id' in ('open','work','verify')) then raise check_violation using message='INVICTA_STEP_MISSING'; end if;
 select coalesce(content,value)::jsonb into v_plan from public.ai_memory where scope='plan' and key=r.idempotency_key
   and user_id=j.owner_id and tenant_id is null and agent_id is null;
 if v_plan is null then raise check_violation using message='INVICTA_CHECKPOINT_MISSING'; end if;
 v_plan:=jsonb_set(jsonb_set(jsonb_set(jsonb_set(v_plan,'{status}',to_jsonb(case when v_terminal='completed' then 'done' else 'failed' end)),
   '{steps,0,status}',to_jsonb(case when v_terminal='completed' then 'done' else 'failed' end)),
   '{steps,1,status}',to_jsonb(case when v_terminal='completed' then 'done' else 'failed' end)),
   '{steps,2,status}',to_jsonb(case when v_terminal='completed' then 'done' else 'failed' end));
 if v_terminal='completed' then
   update public.studio_run_steps set status='verified',completed_at=statement_timestamp(),updated_at=statement_timestamp(),
     output=case input->>'plan_step_id' when 'open' then jsonb_build_object('session_id',j.session_id,'task_id',j.task_id)
       when 'work' then jsonb_build_object('steps',p_payload->'steps','totalTokens',p_payload->'totalTokens','finalUrl',p_payload->'finalUrl')
       else p_payload end,
     evidence=jsonb_build_array(p_payload)
     where run_id=r.id and input->>'plan_step_id' in ('open','work','verify');
 elsif v_terminal='refunded' then
   update public.studio_run_steps set status='failed',completed_at=statement_timestamp(),updated_at=statement_timestamp(),
     output=jsonb_build_object('refunded',true,'credit_receipt_id',v_refund),
     error=jsonb_build_object('message','Browser job was not executed; credits returned')
     where run_id=r.id and input->>'plan_step_id' in ('open','work','verify');
 else
   update public.studio_run_steps set status='failed',completed_at=statement_timestamp(),updated_at=statement_timestamp(),
     output=jsonb_build_object('failed',true,'reason',v_reason,'refunded',false),
     error=jsonb_build_object('message',v_reason)
     where run_id=r.id and input->>'plan_step_id' in ('open','work','verify');
 end if;
 v_version:=public.project_studio_plan_checkpoint_v1(r.id,r.user_id,null,r.checkpoint_version,v_plan,true);
 if v_version is null then raise check_violation using message='INVICTA_CHECKPOINT_UNVERIFIED'; end if;
 update public.invicta_browser_jobs set state=v_terminal,
   result=case when v_terminal='completed' then p_payload
     when v_terminal='failed' then jsonb_build_object('failed',true,'reason',v_reason,'refunded',false) else j.result end,
   refund_receipt_id=coalesce(v_refund,j.refund_receipt_id),updated_at=statement_timestamp() where run_id=j.run_id;
 select id into v_step_id from public.studio_run_steps where run_id=r.id
   and input->>'plan_step_id'=case when v_terminal='completed' then 'verify' else 'open' end;
 insert into public.studio_run_events(run_id,step_id,event_type,level,message,payload)
   values(r.id,v_step_id,case when v_terminal='completed' then 'step.verified' else 'step.failed' end,
     case when v_terminal='completed' then 'info' else 'warning' end,
     case when v_terminal='completed' then 'Browser job completed; the result was verified against the bound browser task record'
       when v_terminal='refunded' then 'Browser job not executed; credits returned'
       else 'Browser job failed: '||v_reason end,
     case when v_terminal='completed' then p_payload
       when v_terminal='refunded' then jsonb_build_object('refund_receipt_id',v_refund)
       else jsonb_build_object('reason',v_reason,'refunded',false) end);
 return jsonb_build_object('ok',true,'refund_receipt_id',v_refund);
end;
$$;

revoke all on function public.transition_invicta_browser_job_v1(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.transition_invicta_browser_job_v1(uuid,uuid,text,jsonb) to service_role;
