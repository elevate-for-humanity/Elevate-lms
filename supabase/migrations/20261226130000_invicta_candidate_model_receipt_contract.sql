-- Align the exact customer inference receipt with the actual Elevate provider.
-- No customer data, privileges, billing rules, model admission flags or execution scopes change.
do $contract$
declare v_oid oid:=to_regprocedure('public.transition_invicta_candidate_v1(uuid,uuid,text,jsonb)'); v_body text;
begin
  select encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') into v_body
    from pg_proc p where p.oid=v_oid and not p.prosecdef and p.proconfig @> array['search_path=""']
      and not has_function_privilege('anon',p.oid,'execute')
      and not has_function_privilege('authenticated',p.oid,'execute')
      and has_function_privilege('service_role',p.oid,'execute');
  if v_body is null or v_body not in ('b2d4357234a209f7c943c5f79a378a0abbf56c5cf12af3e2a3da92ea3b67c40e','cc423323d541c6ecec004ca6119cba52d60d1a912211f5082052a6fed16c3e27') then
    raise exception 'INVICTA_RECEIPT_CONTRACT_PREDECESSOR_UNVERIFIED';
  end if;
end;
$contract$;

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
-- Replacing the function must retain the existing service-only boundary.
do $contract$
begin
  if not exists(select 1 from pg_proc p where p.oid=to_regprocedure('public.transition_invicta_candidate_v1(uuid,uuid,text,jsonb)')
    and not p.prosecdef and p.proconfig @> array['search_path=""']
    and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='cc423323d541c6ecec004ca6119cba52d60d1a912211f5082052a6fed16c3e27'
    and not has_function_privilege('anon',p.oid,'execute')
    and not has_function_privilege('authenticated',p.oid,'execute')
    and has_function_privilege('service_role',p.oid,'execute')) then
    raise exception 'INVICTA_RECEIPT_CONTRACT_SUCCESSOR_UNVERIFIED';
  end if;
end;
$contract$;
