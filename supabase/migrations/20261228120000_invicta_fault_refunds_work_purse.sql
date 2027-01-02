-- Invicta, Dec 28, 2026 (owner rulings): fault-based credit refunds,
-- two credit purses, and the Browser's work-credit wallet.
--
-- 1. FAULT-BASED REFUNDS. A Studio job that fails after its plan is
--    recorded keeps its charge today, whatever the cause. The owner
--    ruled: a failed job auto-refunds when the failure is Invicta's
--    fault, not the customer's. public.invicta_failure_fault classifies
--    every failure reason the lane executors record: 'invicta'
--    (engine / provider / infrastructure / internal-consistency),
--    'customer' (invalid inputs, the customer's own repo, accounts,
--    approvals and aborts, policy refusals of customer-requested
--    scope), 'unknown' (the recorded reason cannot reliably assign
--    fault - the charge is kept, exactly as before; those classes are
--    named in the lane report, never guessed into a bucket). The
--    general, platform and browser transition functions now return the
--    charge inside their 'fail' settle when the fault is Invicta's,
--    recording the refund on the job (studio_job_refund /
--    browser_job_refund ledger row, metadata fault='invicta').
--    Pre-plan behavior is unchanged: the 'refund' action still returns
--    every pre-plan failure regardless of reason, and duplicate /
--    internal-retry idempotence is untouched. The candidate lane's
--    transition function has no post-plan 'fail' settle at all (its
--    failures remain for reconciliation), so it is not changed here;
--    the classifier already covers its reason codes for the day it
--    gains one.
--
-- 2. TWO PURSES. Credits split into REGULAR credits (the existing
--    'invicta' wallet - Studio jobs and everything else) and WORK
--    credits (a second wallet under app_slug 'invicta-work', spent
--    ONLY by the Browser when it works outside the app for the
--    customer). The browser admission functions (v1 and v2) now debit
--    the work wallet at the unchanged flat browser_job rate; the
--    browser transition returns refunds to whichever purse the job's
--    receipt actually came from, so a job admitted before this split
--    still settles against the regular wallet it was charged to.
--    Nothing pools: no code path moves value between the purses.

create or replace function public.invicta_failure_fault(p_reason text)
returns text language sql immutable set search_path='' as $$
  select case
    when p_reason in (
    'INVICTA_BROWSER_CREDIT_RECEIPT_UNVERIFIED',
    'INVICTA_BROWSER_EXECUTION_RECONCILIATION_REQUIRED',
    'INVICTA_BROWSER_JOB_MISSING',
    'INVICTA_BROWSER_PLANNER_FAILED',
    'INVICTA_BROWSER_RESULT_UNVERIFIED',
    'INVICTA_BROWSER_RUNTIME_UNAVAILABLE',
    'INVICTA_BROWSER_SESSION_BIND_UNVERIFIED',
    'INVICTA_BROWSER_SESSION_UNAVAILABLE',
    'INVICTA_BROWSER_SNAPSHOT_FAILED',
    'INVICTA_BROWSER_TASK_COMMAND_MISMATCH',
    'INVICTA_BROWSER_TASK_MISSING',
    'INVICTA_BROWSER_TASK_UNAVAILABLE',
    'INVICTA_CANDIDATE_BLOB_UNVERIFIED',
    'INVICTA_CANDIDATE_BRANCH_CONTENT_CONFLICT',
    'INVICTA_CANDIDATE_BRANCH_CREATE_UNVERIFIED',
    'INVICTA_CANDIDATE_BRANCH_REF_UNVERIFIED',
    'INVICTA_CANDIDATE_CANDIDATE_BLOB_UNVERIFIED',
    'INVICTA_CANDIDATE_CHECKPOINT_MISMATCH',
    'INVICTA_CANDIDATE_CHECKPOINT_MISSING',
    'INVICTA_CANDIDATE_CHECKPOINT_NOT_DURABLE',
    'INVICTA_CANDIDATE_CHECKPOINT_REQUIRED',
    'INVICTA_CANDIDATE_COMMIT_READBACK_UNVERIFIED',
    'INVICTA_CANDIDATE_COMMIT_RECEIPT_NOT_DURABLE',
    'INVICTA_CANDIDATE_CREDIT_RECEIPT_UNVERIFIED',
    'INVICTA_CANDIDATE_INFERENCE_RECONCILIATION_REQUIRED',
    'INVICTA_CANDIDATE_INVALID_MODEL_OUTPUT',
    'INVICTA_CANDIDATE_JOB_MISSING',
    'INVICTA_CANDIDATE_MODEL_RECEIPT_NOT_DURABLE',
    'INVICTA_CANDIDATE_MODEL_RECEIPT_UNVERIFIED',
    'INVICTA_CANDIDATE_PROVIDER_REQUEST_FAILED',
    'INVICTA_CANDIDATE_PROVIDER_RESPONSE_UNCERTAIN',
    'INVICTA_CANDIDATE_SELECTED_MODEL_UNAVAILABLE',
    'INVICTA_CANDIDATE_UNSAFE_PROVIDER_PATH',
    'INVICTA_CANDIDATE_WRITE_RECONCILIATION_REQUIRED',
    'INVICTA_GENERAL_BASE_UNVERIFIED',
    'INVICTA_GENERAL_BLOB_UNVERIFIED',
    'INVICTA_GENERAL_BRANCH_CONTENT_CONFLICT',
    'INVICTA_GENERAL_BRANCH_REF_UNVERIFIED',
    'INVICTA_GENERAL_CHECKPOINT_MISMATCH',
    'INVICTA_GENERAL_COMMIT_READBACK_UNVERIFIED',
    'INVICTA_GENERAL_COMMIT_RECEIPT_NOT_DURABLE',
    'INVICTA_GENERAL_COMMIT_UNVERIFIED',
    'INVICTA_GENERAL_CREDIT_RECEIPT_UNVERIFIED',
    'INVICTA_GENERAL_INFERENCE_RECONCILIATION_REQUIRED',
    'INVICTA_GENERAL_INVALID_MODEL_OUTPUT',
    'INVICTA_GENERAL_JOB_MISSING',
    'INVICTA_GENERAL_MODEL_RECEIPT_UNVERIFIED',
    'INVICTA_GENERAL_PLAN_MISSING',
    'INVICTA_GENERAL_PLAN_NOT_DURABLE',
    'INVICTA_GENERAL_PLAN_REQUIRED',
    'INVICTA_GENERAL_PROVIDER_REQUEST_FAILED',
    'INVICTA_GENERAL_PROVIDER_RESPONSE_UNCERTAIN',
    'INVICTA_GENERAL_SELECTED_MODEL_UNAVAILABLE',
    'INVICTA_GENERAL_TREE_UNVERIFIED',
    'INVICTA_GENERAL_UNSAFE_PROVIDER_PATH',
    'INVICTA_GENERAL_WRITE_RECONCILIATION_REQUIRED',
    'INVICTA_PLATFORM_CHECKPOINT_MISMATCH',
    'INVICTA_PLATFORM_COMMIT_RECEIPT_NOT_DURABLE',
    'INVICTA_PLATFORM_CREDIT_RECEIPT_UNVERIFIED',
    'INVICTA_PLATFORM_INFERENCE_RECONCILIATION_REQUIRED',
    'INVICTA_PLATFORM_INVALID_MODEL_OUTPUT',
    'INVICTA_PLATFORM_JOB_MISSING',
    'INVICTA_PLATFORM_MODEL_RECEIPT_UNVERIFIED',
    'INVICTA_PLATFORM_PLAN_MISSING',
    'INVICTA_PLATFORM_PLAN_NOT_DURABLE',
    'INVICTA_PLATFORM_PLAN_REQUIRED',
    'INVICTA_PLATFORM_READBACK_UNVERIFIED',
    'INVICTA_PLATFORM_SELECTED_MODEL_UNAVAILABLE'
    ) then 'invicta'
    when p_reason in (
    'INVICTA_BROWSER_APPROVAL_REQUIRED',
    'INVICTA_BROWSER_AUTHENTICATION_REQUIRED',
    'INVICTA_BROWSER_JOB_IDENTITY_INVALID',
    'INVICTA_BROWSER_PAYMENT_CONFIRMATION_EXPIRED',
    'INVICTA_BROWSER_TASK_CANCELLED',
    'INVICTA_BROWSER_VAULT_LOGIN_UNAVAILABLE',
    'INVICTA_CANDIDATE_AUTOMATIC_EXECUTION_UNVERIFIED',
    'INVICTA_CANDIDATE_BASE_MOVED',
    'INVICTA_CANDIDATE_INTENSITY_CONTEXT_LIMIT',
    'INVICTA_CANDIDATE_JOB_IDENTITY_INVALID',
    'INVICTA_CANDIDATE_PROTECTED_BRANCH',
    'INVICTA_CANDIDATE_REPOSITORY_OWNER_MISMATCH',
    'INVICTA_GENERAL_AUTOMATIC_EXECUTION_UNVERIFIED',
    'INVICTA_GENERAL_BASE_MOVED',
    'INVICTA_GENERAL_INTENSITY_CONTEXT_LIMIT',
    'INVICTA_GENERAL_JOB_IDENTITY_INVALID',
    'INVICTA_GENERAL_PROTECTED_BRANCH',
    'INVICTA_GENERAL_REPOSITORY_OWNER_MISMATCH',
    'INVICTA_GENERAL_REPOSITORY_TOO_LARGE',
    'INVICTA_PLATFORM_INTENSITY_CONTEXT_LIMIT',
    'INVICTA_PLATFORM_JOB_IDENTITY_INVALID'
    ) then 'customer'
    else 'unknown' end;
$$;
revoke all on function public.invicta_failure_fault(text) from public, anon, authenticated;
grant execute on function public.invicta_failure_fault(text) to service_role;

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
 v_provider:=case j.model_id when 'elevate' then 'elevate' when 'gemini-flash' then 'gemini' else 'openai' end;
 v_model:=case j.model_id when 'elevate' then 'elevate-admin-runtime' when 'gemini-flash' then 'gemini-3.8-flash' else 'gpt-4.1-mini' end;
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
   -- A failure after the plan was recorded may have staged a branch.
   -- Fault-based refund (owner ruling, Dec 28, 2026): when the
   -- recorded reason classifies as an Invicta-side failure
   -- (public.invicta_failure_fault), the charge is returned in this
   -- same settle and recorded on the job; the job still ends
   -- truthfully failed. Customer-side and unclassifiable reasons
   -- keep the charge, exactly as before.
   if j.state not in ('planning','planned','reconcile')
     or jsonb_typeof(p_payload) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_payload) k where k not in ('reason'))
     or coalesce(p_payload->>'reason','') !~ '^INVICTA_[A-Z0-9_]{1,70}$' then return null; end if;
   v_reason:=p_payload->>'reason';
   if public.invicta_failure_fault(v_reason)='invicta' then
     if j.credit_cost>0 then
       update public.user_app_credit_wallets set balance=balance+j.credit_cost,lifetime_used=lifetime_used-j.credit_cost,updated_at=statement_timestamp()
         where user_id=j.owner_id and app_slug='invicta' and lifetime_used>=j.credit_cost returning balance into v_balance;
       if not found then raise check_violation using message='INVICTA_CREDIT_REFUND_UNVERIFIED'; end if;
     else
       select balance into v_balance from public.user_app_credit_wallets where user_id=j.owner_id and app_slug='invicta';
     end if;
     insert into public.user_app_credit_ledger(user_id,app_slug,operation,credits_delta,balance_after,source,metadata)
       values(j.owner_id,'invicta','studio_job_refund',j.credit_cost,coalesce(v_balance,0),'refund',
         jsonb_build_object('invicta_run_id',j.run_id,'original_receipt',j.credit_receipt_id,'lane','general_job','fault','invicta','fault_refund',true)) returning id into v_refund;
   end if;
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
     output=jsonb_build_object('failed',true,'reason',v_reason,'refunded',v_refund is not null,'refund_receipt_id',v_refund),
     error=jsonb_build_object('message',v_reason)
     where run_id=r.id and input->>'plan_step_id' in ('plan','build','verify');
 end if;
 v_version:=public.project_studio_plan_checkpoint_v1(r.id,r.user_id,null,r.checkpoint_version,v_plan,true);
 if v_version is null then raise check_violation using message='INVICTA_CHECKPOINT_UNVERIFIED'; end if;
 update public.invicta_general_jobs set state=v_terminal,
   result=case when v_terminal='staged' then p_payload
     when v_terminal='failed' then jsonb_build_object('failed',true,'reason',v_reason,'refunded',v_refund is not null,'refund_receipt_id',v_refund) else j.result end,
   refund_receipt_id=coalesce(v_refund,j.refund_receipt_id),updated_at=statement_timestamp() where run_id=j.run_id;
 select id into v_step_id from public.studio_run_steps where run_id=r.id
   and input->>'plan_step_id'=case when v_terminal='staged' then 'verify' else 'plan' end;
 insert into public.studio_run_events(run_id,step_id,event_type,level,message,payload)
   values(r.id,v_step_id,case when v_terminal='staged' then 'step.verified' else 'step.failed' end,
     case when v_terminal='staged' then 'info' else 'warning' end,
     case when v_terminal='staged' then 'General job staged on a branch in the customer repository; every staged file verified by readback; tests and deployment not verified'
       when v_terminal='refunded' then 'General job not staged; credits returned'
       else 'General job failed: '||v_reason||(case when v_refund is not null then '; credits returned - the failure was on Invicta' else '' end) end,
     case when v_terminal='staged' then p_payload
       when v_terminal='refunded' then jsonb_build_object('refund_receipt_id',v_refund)
       else jsonb_build_object('reason',v_reason,'refunded',v_refund is not null,'refund_receipt_id',v_refund) end);
 return jsonb_build_object('ok',true,'refund_receipt_id',v_refund);
end;
$$;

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
   -- Fault-based refund (owner ruling, Dec 28, 2026): when the
   -- recorded reason classifies as an Invicta-side failure
   -- (public.invicta_failure_fault), the charge is returned in this
   -- same settle and recorded on the job; the job still ends
   -- truthfully failed. Customer-side and unclassifiable reasons
   -- keep the charge, exactly as before.
   if public.invicta_failure_fault(v_reason)='invicta' then
     if j.credit_cost>0 then
       update public.user_app_credit_wallets set balance=balance+j.credit_cost,lifetime_used=lifetime_used-j.credit_cost,updated_at=statement_timestamp()
         where user_id=j.owner_id and app_slug='invicta' and lifetime_used>=j.credit_cost returning balance into v_balance;
       if not found then raise check_violation using message='INVICTA_CREDIT_REFUND_UNVERIFIED'; end if;
     else
       select balance into v_balance from public.user_app_credit_wallets where user_id=j.owner_id and app_slug='invicta';
     end if;
     insert into public.user_app_credit_ledger(user_id,app_slug,operation,credits_delta,balance_after,source,metadata)
       values(j.owner_id,'invicta','studio_job_refund',j.credit_cost,coalesce(v_balance,0),'refund',
         jsonb_build_object('invicta_run_id',j.run_id,'original_receipt',j.credit_receipt_id,'lane','platform_job','fault','invicta','fault_refund',true)) returning id into v_refund;
   end if;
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
     output=jsonb_build_object('failed',true,'reason',v_reason,'refunded',v_refund is not null,'refund_receipt_id',v_refund),
     error=jsonb_build_object('message',v_reason)
     where run_id=r.id and input->>'plan_step_id' in ('plan','build','verify');
 end if;
 v_version:=public.project_studio_plan_checkpoint_v1(r.id,r.user_id,null,r.checkpoint_version,v_plan,true);
 if v_version is null then raise check_violation using message='INVICTA_CHECKPOINT_UNVERIFIED'; end if;
 update public.invicta_platform_jobs set state=v_terminal,
   result=case when v_terminal='staged' then p_payload
     when v_terminal='failed' then jsonb_build_object('failed',true,'reason',v_reason,'refunded',v_refund is not null,'refund_receipt_id',v_refund) else j.result end,
   refund_receipt_id=coalesce(v_refund,j.refund_receipt_id),updated_at=statement_timestamp() where run_id=j.run_id;
 select id into v_step_id from public.studio_run_steps where run_id=r.id
   and input->>'plan_step_id'=case when v_terminal='staged' then 'verify' else 'plan' end;
 insert into public.studio_run_events(run_id,step_id,event_type,level,message,payload)
   values(r.id,v_step_id,case when v_terminal='staged' then 'step.verified' else 'step.failed' end,
     case when v_terminal='staged' then 'info' else 'warning' end,
     case when v_terminal='staged' then 'Platform job built in the Invicta-provided workspace; every file verified by readback; tests and deployment not verified'
       when v_terminal='refunded' then 'Platform job not built; credits returned'
       else 'Platform job failed: '||v_reason||(case when v_refund is not null then '; credits returned - the failure was on Invicta' else '' end) end,
     case when v_terminal='staged' then p_payload
       when v_terminal='refunded' then jsonb_build_object('refund_receipt_id',v_refund)
       else jsonb_build_object('reason',v_reason,'refunded',v_refund is not null,'refund_receipt_id',v_refund) end);
 return jsonb_build_object('ok',true,'refund_receipt_id',v_refund);
end;
$function$;

create or replace function public.transition_invicta_browser_job_v1(p_run_id uuid,p_owner_id uuid,p_action text,p_payload jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare
 j public.invicta_browser_jobs%rowtype;
 r public.studio_runs%rowtype;
 t public.ai_tasks%rowtype;
 v_plan jsonb;
 v_balance integer;
 v_refund uuid;
 v_purse text;
 v_version integer;
 v_terminal text := null;
 v_reason text := null;
 v_step_id uuid;
begin
 select * into j from public.invicta_browser_jobs where run_id=p_run_id and owner_id=p_owner_id for update;
 if not found then return null; end if;
 -- The receipt's purse: browser jobs admitted after the two-purse
 -- split (owner ruling, Dec 28, 2026) hold their receipt in the
 -- Browser work-credit wallet ('invicta-work'); jobs admitted
 -- before it hold theirs in the regular wallet ('invicta').
 -- Refunds return to whichever purse the charge came from.
 select c.app_slug into v_purse from public.user_app_credit_ledger c where c.id=j.credit_receipt_id and c.user_id=j.owner_id
    and c.app_slug in ('invicta','invicta-work') and c.credits_delta=-j.credit_cost and c.metadata->>'invicta_run_id'=j.run_id::text;
 if v_purse is null then return null; end if;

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
       where user_id=j.owner_id and app_slug=v_purse and lifetime_used>=j.credit_cost returning balance into v_balance;
     if not found then raise check_violation using message='INVICTA_CREDIT_REFUND_UNVERIFIED'; end if;
   else
     select balance into v_balance from public.user_app_credit_wallets where user_id=j.owner_id and app_slug=v_purse;
   end if;
   insert into public.user_app_credit_ledger(user_id,app_slug,operation,credits_delta,balance_after,source,metadata)
     values(j.owner_id,v_purse,'browser_job_refund',j.credit_cost,coalesce(v_balance,0),'refund',
       jsonb_build_object('invicta_run_id',j.run_id,'original_receipt',j.credit_receipt_id,'lane','browser_job')) returning id into v_refund;
   v_terminal:='refunded';
 elsif p_action='fail' then
   if j.state='failed' then return case when p_payload->>'reason' is not distinct from j.result->>'reason' then jsonb_build_object('ok',true) else null end; end if;
   -- A failure after execution began may already have run page actions.
   -- Fault-based refund (owner ruling, Dec 28, 2026): when the
   -- recorded reason classifies as an Invicta-side failure
   -- (public.invicta_failure_fault), the charge is returned in this
   -- same settle and recorded on the job; the job still ends
   -- truthfully failed. Customer-side and unclassifiable reasons
   -- keep the charge, exactly as before.
   if j.state not in ('executing')
     or jsonb_typeof(p_payload) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_payload) k where k not in ('reason'))
     or coalesce(p_payload->>'reason','') !~ '^INVICTA_[A-Z0-9_]{1,70}$' then return null; end if;
   v_reason:=p_payload->>'reason';
   if public.invicta_failure_fault(v_reason)='invicta' then
     if j.credit_cost>0 then
       update public.user_app_credit_wallets set balance=balance+j.credit_cost,lifetime_used=lifetime_used-j.credit_cost,updated_at=statement_timestamp()
         where user_id=j.owner_id and app_slug=v_purse and lifetime_used>=j.credit_cost returning balance into v_balance;
       if not found then raise check_violation using message='INVICTA_CREDIT_REFUND_UNVERIFIED'; end if;
     else
       select balance into v_balance from public.user_app_credit_wallets where user_id=j.owner_id and app_slug=v_purse;
     end if;
     insert into public.user_app_credit_ledger(user_id,app_slug,operation,credits_delta,balance_after,source,metadata)
       values(j.owner_id,v_purse,'browser_job_refund',j.credit_cost,coalesce(v_balance,0),'refund',
         jsonb_build_object('invicta_run_id',j.run_id,'original_receipt',j.credit_receipt_id,'lane','browser_job','fault','invicta','fault_refund',true)) returning id into v_refund;
   end if;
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
     evidence=case when input->>'plan_step_id'='verify' then jsonb_build_array(p_payload) else '[]'::jsonb end
     where run_id=r.id and input->>'plan_step_id' in ('open','work','verify');
 elsif v_terminal='refunded' then
   update public.studio_run_steps set status='failed',completed_at=statement_timestamp(),updated_at=statement_timestamp(),
     output=jsonb_build_object('refunded',true,'credit_receipt_id',v_refund),
     error=jsonb_build_object('message','Browser job was not executed; credits returned')
     where run_id=r.id and input->>'plan_step_id' in ('open','work','verify');
 else
   update public.studio_run_steps set status='failed',completed_at=statement_timestamp(),updated_at=statement_timestamp(),
     output=jsonb_build_object('failed',true,'reason',v_reason,'refunded',v_refund is not null,'refund_receipt_id',v_refund),
     error=jsonb_build_object('message',v_reason)
     where run_id=r.id and input->>'plan_step_id' in ('open','work','verify');
 end if;
 v_version:=public.project_studio_plan_checkpoint_v1(r.id,r.user_id,null,r.checkpoint_version,v_plan,true);
 if v_version is null then raise check_violation using message='INVICTA_CHECKPOINT_UNVERIFIED'; end if;
 update public.invicta_browser_jobs set state=v_terminal,
   result=case when v_terminal='completed' then p_payload
     when v_terminal='failed' then jsonb_build_object('failed',true,'reason',v_reason,'refunded',v_refund is not null,'refund_receipt_id',v_refund) else j.result end,
   refund_receipt_id=coalesce(v_refund,j.refund_receipt_id),updated_at=statement_timestamp() where run_id=j.run_id;
 select id into v_step_id from public.studio_run_steps where run_id=r.id
   and input->>'plan_step_id'=case when v_terminal='completed' then 'verify' else 'open' end;
 insert into public.studio_run_events(run_id,step_id,event_type,level,message,payload)
   values(r.id,v_step_id,case when v_terminal='completed' then 'step.verified' else 'step.failed' end,
     case when v_terminal='completed' then 'info' else 'warning' end,
     case when v_terminal='completed' then 'Browser job completed; the result was verified against the bound browser task record'
       when v_terminal='refunded' then 'Browser job not executed; credits returned'
       else 'Browser job failed: '||v_reason||(case when v_refund is not null then '; work credits returned - the failure was on Invicta' else '' end) end,
     case when v_terminal='completed' then p_payload
       when v_terminal='refunded' then jsonb_build_object('refund_receipt_id',v_refund)
       else jsonb_build_object('reason',v_reason,'refunded',v_refund is not null,'refund_receipt_id',v_refund) end);
 return jsonb_build_object('ok',true,'refund_receipt_id',v_refund);
end;
$$;

create or replace function public.admit_invicta_browser_job_v2(
  p_user_id uuid,p_request_id uuid,p_goal text,p_model text,p_intensity text,
  p_tier text default 'browse',p_vault_item_id uuid default null
) returns jsonb language plpgsql set search_path='' as $$
declare
  w public.invicta_customer_workspaces%rowtype;
  j public.invicta_browser_jobs%rowtype;
  v_admin boolean;
  v_limit integer;
  v_cost integer;
  v_balance integer;
  v_ledger uuid;
  v_graph jsonb;
  v_plan jsonb;
  v_scope jsonb;
  v_plan_id text:='invicta-browser:'||p_request_id::text;
  v_version integer;
  v_workspace_id uuid;
begin
  if p_user_id is null or p_request_id is null or p_goal is null or length(trim(p_goal))=0 or octet_length(p_goal)>4000
    or p_model not in ('elevate','gemini-flash','openai-gpt-4-1-mini')
    or p_intensity not in ('light','standard','deep')
    or p_model is null or p_intensity is null
    or p_tier is null or p_tier not in ('browse','work')
    or (p_tier='browse' and p_vault_item_id is not null)
    then raise check_violation using message='INVICTA_BROWSER_INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended('invicta:'||p_user_id::text,0));
  select * into j from public.invicta_browser_jobs where owner_id=p_user_id and request_id=p_request_id;
  if found then
    if j.goal is distinct from p_goal or j.model_id is distinct from p_model or j.intensity is distinct from p_intensity
      or j.tier is distinct from p_tier or j.vault_item_id is distinct from p_vault_item_id
      then raise check_violation using message='INVICTA_IDEMPOTENCY_COLLISION'; end if;
    return jsonb_build_object('status','accepted','run_id',j.run_id,'credit_receipt_id',j.credit_receipt_id,
      'credit_cost',j.credit_cost,'scope',j.scope,'state',j.state,'duplicate',true,'tier',j.tier);
  end if;
  -- A named vault login must be the customer's own login item.
  -- Anything else is refused before any charge, by name.
  if p_vault_item_id is not null and not exists(
    select 1 from public.invicta_customer_vault_items v
    where v.id=p_vault_item_id and v.user_id=p_user_id and v.kind='login'
  ) then raise check_violation using message='INVICTA_BROWSER_VAULT_ITEM_INVALID'; end if;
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
  -- No workspace requirement: browser work runs in the platform's
  -- isolated browser, never in the customer's repository or project.
  -- The workspace id is correlation only, recorded when a row exists.
  select * into w from public.invicta_customer_workspaces where user_id=p_user_id for share;
  v_workspace_id:=case when found then w.id else null end;
  -- Flat browser_job rate from the credit policy; the tier and the
  -- intensity change the work the job may do, never its price.
  v_cost:=case when v_admin then 0 else 5 end;
    -- Two purses (owner ruling, Dec 28, 2026): the Browser spends
  -- WORK credits only - the 'invicta-work' wallet - never the regular
  -- credit wallet. Studio work spends the regular wallet only.
  select balance into v_balance from public.user_app_credit_wallets where user_id=p_user_id and app_slug='invicta-work' for update;
  if v_cost>0 and (v_balance is null or v_balance<v_cost) then return jsonb_build_object('status','insufficient_credits'); end if;
  v_scope:=jsonb_build_object('user_id',p_user_id,'workspace_id',v_workspace_id,'tier',p_tier);
  v_plan:=jsonb_build_object('id',v_plan_id,'goal',p_goal,'status','pending','created_at',statement_timestamp(),
    'steps',jsonb_build_array(
      jsonb_build_object('id','open','order',1,'status','pending','title','Open the browser session',
        'runner','invicta-customer-browser','command','Open an isolated browser session owned by the customer'),
      jsonb_build_object('id','work','order',2,'status','pending','title','Do the work in the browser',
        'runner','invicta-customer-browser','command',case when p_tier='work'
          then 'Plan and run browser turns against the goal; the work tier may sign in with the customer''s vault login and fill in and submit forms. A purchase or payment step always stops for the customer''s own confirmation of that step'
          else 'Plan and run browser turns against the goal, checkpointing every step on the bound browser task' end),
      jsonb_build_object('id','verify','order',3,'status','pending','title','Verify the result from the task record',
        'runner','invicta-customer-browser','command','Read the terminal receipt back from the bound browser task record and verify it')));
  v_graph:=public.ensure_studio_plan_graph_v1(jsonb_build_object('user_id',p_user_id,
    'context',jsonb_build_object('plan_id',v_plan_id,'invicta_execution_kind','browser_job','invicta_scope',v_scope),
    'command',p_goal,'goal',p_goal,'idempotency_key','plan:'||v_plan_id),
    jsonb_build_array(
      jsonb_build_object('ordinal',1,'name','Open the browser session','specialist','invicta-customer-browser',
        'status','pending','required',true,'input',jsonb_build_object('plan_step_id','open'),
        'output','{}'::jsonb,'evidence','[]'::jsonb,'max_attempts',1),
      jsonb_build_object('ordinal',2,'name','Do the work in the browser','specialist','invicta-customer-browser',
        'status','pending','required',true,'input',jsonb_build_object('plan_step_id','work'),
        'output','{}'::jsonb,'evidence','[]'::jsonb,'max_attempts',1),
      jsonb_build_object('ordinal',3,'name','Verify the result from the task record','specialist','invicta-customer-browser',
        'status','pending','required',true,'input',jsonb_build_object('plan_step_id','verify'),
        'output','{}'::jsonb,'evidence','[]'::jsonb,'max_attempts',1)),'[]'::jsonb);
  v_version:=public.project_studio_plan_checkpoint_v1((v_graph->>'id')::uuid,p_user_id,null,
    (v_graph->>'checkpoint_version')::integer,v_plan,false);
  if v_version is null then raise check_violation using message='INVICTA_CHECKPOINT_UNVERIFIED'; end if;
  if v_cost>0 then
    update public.user_app_credit_wallets set balance=balance-v_cost,lifetime_used=lifetime_used+v_cost,updated_at=statement_timestamp()
      where user_id=p_user_id and app_slug='invicta-work' returning balance into v_balance;
  end if;
  insert into public.user_app_credit_ledger(user_id,app_slug,operation,credits_delta,balance_after,source,metadata)
    values(p_user_id,'invicta-work','browser_job',-v_cost,coalesce(v_balance,0),'usage',
      jsonb_build_object('invicta_run_id',v_graph->>'id','model',p_model,'intensity',p_intensity,'reservation',true,'lane','browser_job','tier',p_tier))
    returning id into v_ledger;
  insert into public.invicta_browser_jobs(run_id,owner_id,request_id,scope,goal,model_id,intensity,credit_receipt_id,credit_cost,tier,vault_item_id)
    values((v_graph->>'id')::uuid,p_user_id,p_request_id,v_scope,p_goal,p_model,p_intensity,v_ledger,v_cost,p_tier,p_vault_item_id);
  insert into public.studio_run_events(run_id,event_type,level,message,payload)
    values((v_graph->>'id')::uuid,'invicta.job.submitted','info',
      case when p_tier='work'
        then 'Customer browser job reserved (work tier); isolated browser session — the job may sign in with the customer''s vault login and submit forms under their instruction; a purchase or payment step always stops for the customer''s own confirmation'
        else 'Customer browser job reserved; isolated browser session, no purchase or irreversible action permitted' end,
      jsonb_build_object('job_kind','browser','operation','browser_job','credit_cost',v_cost,'model',p_model,'intensity',p_intensity,
        'tier',p_tier,'vault_login',p_vault_item_id is not null));
  return jsonb_build_object('status','accepted','run_id',v_graph->>'id','credit_receipt_id',v_ledger,
    'credit_cost',v_cost,'scope',v_scope,'state','reserved','duplicate',false,'tier',p_tier);
end;
$$;

create or replace function public.admit_invicta_browser_job_v1(
  p_user_id uuid,p_request_id uuid,p_goal text,p_model text,p_intensity text
) returns jsonb language plpgsql set search_path='' as $$
declare
  w public.invicta_customer_workspaces%rowtype;
  j public.invicta_browser_jobs%rowtype;
  v_admin boolean;
  v_limit integer;
  v_cost integer;
  v_balance integer;
  v_ledger uuid;
  v_graph jsonb;
  v_plan jsonb;
  v_scope jsonb;
  v_plan_id text:='invicta-browser:'||p_request_id::text;
  v_version integer;
  v_workspace_id uuid;
begin
  if p_user_id is null or p_request_id is null or p_goal is null or length(trim(p_goal))=0 or octet_length(p_goal)>4000
    or p_model not in ('elevate','gemini-flash','openai-gpt-4-1-mini')
    or p_intensity not in ('light','standard','deep')
    or p_model is null or p_intensity is null then raise check_violation using message='INVICTA_BROWSER_INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended('invicta:'||p_user_id::text,0));
  select * into j from public.invicta_browser_jobs where owner_id=p_user_id and request_id=p_request_id;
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
  -- No workspace requirement: browser work runs in the platform's
  -- isolated browser, never in the customer's repository or project.
  -- The workspace id is correlation only, recorded when a row exists.
  select * into w from public.invicta_customer_workspaces where user_id=p_user_id for share;
  v_workspace_id:=case when found then w.id else null end;
  -- Flat browser_job rate from the credit policy; intensity changes
  -- the work budget, never the price of a browser job.
  v_cost:=case when v_admin then 0 else 5 end;
    -- Two purses (owner ruling, Dec 28, 2026): the Browser spends
  -- WORK credits only - the 'invicta-work' wallet - never the regular
  -- credit wallet. Studio work spends the regular wallet only.
  select balance into v_balance from public.user_app_credit_wallets where user_id=p_user_id and app_slug='invicta-work' for update;
  if v_cost>0 and (v_balance is null or v_balance<v_cost) then return jsonb_build_object('status','insufficient_credits'); end if;
  v_scope:=jsonb_build_object('user_id',p_user_id,'workspace_id',v_workspace_id);
  v_plan:=jsonb_build_object('id',v_plan_id,'goal',p_goal,'status','pending','created_at',statement_timestamp(),
    'steps',jsonb_build_array(
      jsonb_build_object('id','open','order',1,'status','pending','title','Open the browser session',
        'runner','invicta-customer-browser','command','Open an isolated browser session owned by the customer'),
      jsonb_build_object('id','work','order',2,'status','pending','title','Do the work in the browser',
        'runner','invicta-customer-browser','command','Plan and run browser turns against the goal, checkpointing every step on the bound browser task'),
      jsonb_build_object('id','verify','order',3,'status','pending','title','Verify the result from the task record',
        'runner','invicta-customer-browser','command','Read the terminal receipt back from the bound browser task record and verify it')));
  v_graph:=public.ensure_studio_plan_graph_v1(jsonb_build_object('user_id',p_user_id,
    'context',jsonb_build_object('plan_id',v_plan_id,'invicta_execution_kind','browser_job','invicta_scope',v_scope),
    'command',p_goal,'goal',p_goal,'idempotency_key','plan:'||v_plan_id),
    jsonb_build_array(
      jsonb_build_object('ordinal',1,'name','Open the browser session','specialist','invicta-customer-browser',
        'status','pending','required',true,'input',jsonb_build_object('plan_step_id','open'),
        'output','{}'::jsonb,'evidence','[]'::jsonb,'max_attempts',1),
      jsonb_build_object('ordinal',2,'name','Do the work in the browser','specialist','invicta-customer-browser',
        'status','pending','required',true,'input',jsonb_build_object('plan_step_id','work'),
        'output','{}'::jsonb,'evidence','[]'::jsonb,'max_attempts',1),
      jsonb_build_object('ordinal',3,'name','Verify the result from the task record','specialist','invicta-customer-browser',
        'status','pending','required',true,'input',jsonb_build_object('plan_step_id','verify'),
        'output','{}'::jsonb,'evidence','[]'::jsonb,'max_attempts',1)),'[]'::jsonb);
  v_version:=public.project_studio_plan_checkpoint_v1((v_graph->>'id')::uuid,p_user_id,null,
    (v_graph->>'checkpoint_version')::integer,v_plan,false);
  if v_version is null then raise check_violation using message='INVICTA_CHECKPOINT_UNVERIFIED'; end if;
  if v_cost>0 then
    update public.user_app_credit_wallets set balance=balance-v_cost,lifetime_used=lifetime_used+v_cost,updated_at=statement_timestamp()
      where user_id=p_user_id and app_slug='invicta-work' returning balance into v_balance;
  end if;
  insert into public.user_app_credit_ledger(user_id,app_slug,operation,credits_delta,balance_after,source,metadata)
    values(p_user_id,'invicta-work','browser_job',-v_cost,coalesce(v_balance,0),'usage',
      jsonb_build_object('invicta_run_id',v_graph->>'id','model',p_model,'intensity',p_intensity,'reservation',true,'lane','browser_job'))
    returning id into v_ledger;
  insert into public.invicta_browser_jobs(run_id,owner_id,request_id,scope,goal,model_id,intensity,credit_receipt_id,credit_cost)
    values((v_graph->>'id')::uuid,p_user_id,p_request_id,v_scope,p_goal,p_model,p_intensity,v_ledger,v_cost);
  insert into public.studio_run_events(run_id,event_type,level,message,payload)
    values((v_graph->>'id')::uuid,'invicta.job.submitted','info','Customer browser job reserved; isolated browser session, no purchase or irreversible action permitted',
      jsonb_build_object('job_kind','browser','operation','browser_job','credit_cost',v_cost,'model',p_model,'intensity',p_intensity));
  return jsonb_build_object('status','accepted','run_id',v_graph->>'id','credit_receipt_id',v_ledger,
    'credit_cost',v_cost,'scope',v_scope,'state','reserved','duplicate',false);
end;
$$;

revoke all on function public.transition_invicta_general_job_v1(uuid,uuid,text,jsonb) from public,anon,authenticated;
revoke all on function public.transition_invicta_platform_job_v1(uuid,uuid,text,jsonb) from public,anon,authenticated;
revoke all on function public.transition_invicta_browser_job_v1(uuid,uuid,text,jsonb) from public,anon,authenticated;
revoke all on function public.admit_invicta_browser_job_v1(uuid,uuid,text,text,text) from public,anon,authenticated;
revoke all on function public.admit_invicta_browser_job_v2(uuid,uuid,text,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.transition_invicta_general_job_v1(uuid,uuid,text,jsonb) to service_role;
grant execute on function public.transition_invicta_platform_job_v1(uuid,uuid,text,jsonb) to service_role;
grant execute on function public.transition_invicta_browser_job_v1(uuid,uuid,text,jsonb) to service_role;
grant execute on function public.admit_invicta_browser_job_v1(uuid,uuid,text,text,text) to service_role;
grant execute on function public.admit_invicta_browser_job_v2(uuid,uuid,text,text,text,text,uuid) to service_role;
