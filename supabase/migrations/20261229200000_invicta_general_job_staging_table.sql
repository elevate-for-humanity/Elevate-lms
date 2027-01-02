-- Invicta general jobs: the plan/staging record moves from a JSON
-- dictionary to a real table (owner ruling, Dec 29, 2026: "The deep
-- job should create a table, not a dictionary. Not function.").
--
-- Until now a general (Deep) job's plan lived as one JSON document in
-- invicta_general_jobs.checkpoint, written and read back whole, and
-- the admissibility rules for every planned file (extension set,
-- denied path segments, action and blob shapes) were carried inside
-- transition_invicta_general_job_v1's record_plan validation. The
-- Dec 29, 2026 staging fix (20261229180000) had to amend that
-- function again just to admit the image files the executor
-- provisions. This migration ends that shape:
--
--   * public.invicta_general_job_files -- one row per planned file,
--     written by record_plan as the job works and marked staged by
--     the staged transition. The table's own CHECK constraints are
--     now the admissibility authority (the same rules, carried by
--     the table): path shape and the full extension set including
--     the provisioned image extensions, denied dot/dependency/
--     credential segments, create/modify shape against the original
--     blob, sha/digest shapes, and the staged-state shape. Each row
--     also records its source -- 'model' for a file the model
--     delivered, 'provisioned' for a picture the platform created
--     inside the job -- so asset provisioning state is durable in
--     the record, not only in an event.
--   * invicta_general_jobs gains the plan header as columns
--     (base_sha, branch) with shape checks, so no part of the plan
--     header rides in the dictionary either.
--   * Existing plans are backfilled from their checkpoints (every
--     durable checkpoint predates in-job provisioning, so backfilled
--     rows are source 'model'; staged jobs also carry their staged
--     blob identities from their results). The checkpoint column is
--     left in place as the historical record of pre-rework plans;
--     nothing reads or writes it after this migration.
--   * The same recreation also repairs the staged terminal
--     projection's step evidence: it zeroed the plan and build
--     steps' evidence while marking them verified, which the
--     production trigger enforce_studio_step_start forbids ("Studio
--     step cannot be verified without evidence") -- proven by a
--     rolled-back production rehearsal of the pre-rework function
--     shape, in which the staged action raised on exactly that line.
--     Each verified step now carries its own output as its evidence
--     (the verify step's evidence is unchanged: the staged payload).
--
--   * transition_invicta_general_job_v1 is recreated from the
--     20261229180000 body (production definition plus the image
--     extensions) with exactly the rework above: record_plan
--     validates the envelope and the inference receipt as before,
--     then writes the header columns and the file rows (a row the
--     table refuses returns the lane's null -- invalid plan -- with
--     no partial state); staged validates the result against the
--     table rows and marks them staged; the terminal projection's
--     plan-step output is built from the rows in the checkpoint's
--     original shape. State machine, dispatch fencing, credit
--     settle, fault refunds and liveness are unchanged.

alter table public.invicta_general_jobs add column base_sha text;
alter table public.invicta_general_jobs add column branch text;
alter table public.invicta_general_jobs
  add constraint invicta_general_jobs_base_sha_shape
    check(base_sha is null or base_sha ~ '^[a-f0-9]{40}$'),
  add constraint invicta_general_jobs_branch_shape
    check(branch is null or branch = 'invicta/job-'||run_id::text);

create table if not exists public.invicta_general_job_files(
  run_id uuid not null references public.invicta_general_jobs(run_id) on delete restrict,
  owner_id uuid not null references auth.users(id) on delete restrict,
  ordinal integer not null check(ordinal>=0),
  path text not null,
  action text not null check(action in ('create','modify')),
  source text not null default 'model' check(source in ('model','provisioned')),
  original_blob_sha text,
  new_blob_sha text not null,
  content_digest text not null,
  staged_blob_sha text,
  state text not null default 'planned' check(state in ('planned','staged')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key(run_id,path),
  unique(run_id,ordinal),
  check(path ~ '^[A-Za-z0-9][A-Za-z0-9_./-]*\.(ts|tsx|js|jsx|css|scss|html|md|json|txt|jpg|jpeg|png|webp|gif)$'),
  check(length(path)<=240),
  check(path !~ '(^|/)\.'),
  check(path !~ '//'),
  check(path !~* '(^|/)(node_modules|vendor|\.github)(/|$)'),
  check(path !~* '(^|/)(env|auth|config|credential|secrets?|token|middleware)([./_-]|$)'),
  check(original_blob_sha is null or original_blob_sha ~ '^[a-f0-9]{40}$'),
  check((action='modify') = (original_blob_sha is not null)),
  check(new_blob_sha ~ '^[a-f0-9]{40}$'),
  check(content_digest ~ '^[a-f0-9]{64}$'),
  check(staged_blob_sha is null or staged_blob_sha ~ '^[a-f0-9]{40}$'),
  check(state<>'staged' or staged_blob_sha is not null)
);
alter table public.invicta_general_job_files enable row level security;
revoke all on public.invicta_general_job_files from public,anon,authenticated;
grant select,insert,update on public.invicta_general_job_files to service_role;

-- Backfill: plan headers onto the job columns, plan files into rows.
update public.invicta_general_jobs j
  set base_sha=j.checkpoint->>'baseSha',branch=j.checkpoint->>'branch'
  where j.checkpoint is not null and j.base_sha is null;
insert into public.invicta_general_job_files(
  run_id,owner_id,ordinal,path,action,source,original_blob_sha,new_blob_sha,content_digest,staged_blob_sha,state)
select j.run_id,j.owner_id,(t.ord-1)::integer,t.f->>'path',t.f->>'action','model',
  case when t.f->'originalBlobSha'='null'::jsonb then null else t.f->>'originalBlobSha' end,
  t.f->>'newBlobSha',t.f->>'contentDigest',
  case when j.state='staged' then
    (select rf->>'blobSha' from jsonb_array_elements(coalesce(j.result->'files','[]'::jsonb)) rf
      where rf->>'path'=t.f->>'path') else null end,
  case when j.state='staged' then 'staged' else 'planned' end
from public.invicta_general_jobs j,
  jsonb_array_elements(j.checkpoint->'files') with ordinality as t(f,ord)
where j.checkpoint is not null
on conflict (run_id,path) do nothing;

CREATE OR REPLACE FUNCTION public.transition_invicta_general_job_v1(p_run_id uuid, p_owner_id uuid, p_action text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
 v_checkpoint jsonb;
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
       or exists(select 1 from jsonb_object_keys(f) k where k not in ('path','action','source','originalBlobSha','newBlobSha','contentDigest')))
     or p_payload ? 'source' or p_payload ? 'content' then return null; end if;
   if v_provider<>'elevate' and not exists(select 1 from public.paid_inference_requests p where p.id::text=p_payload->'inference'->>'billingRequestId'
      and p.actor_id=j.owner_id and p.run_id=j.run_id and p.scope_key='invicta:'||j.owner_id::text
      and p.provider=v_provider and p.model=v_model and p.status='completed') then return null; end if;
   -- The plan is written as ROWS in public.invicta_general_job_files
   -- under the job's own header columns (base_sha, branch) -- never
   -- as a JSON dictionary on the job row. The files table's CHECK
   -- constraints are the admissibility authority for every entry
   -- (path shape, extension set, denied segments, action and blob
   -- shapes): an entry the table refuses returns this lane's null
   -- (invalid plan) with no partial state, exactly as the inline
   -- validation did before.
   begin
     update public.invicta_general_jobs set model_receipt=p_payload->'inference',
       base_sha=p_payload->>'baseSha',branch=p_payload->>'branch',state='planned',updated_at=statement_timestamp()
       where run_id=j.run_id;
     insert into public.invicta_general_job_files(run_id,owner_id,ordinal,path,action,source,original_blob_sha,new_blob_sha,content_digest)
       select j.run_id,j.owner_id,(t.ord-1)::integer,t.f->>'path',t.f->>'action',coalesce(t.f->>'source','model'),
         case when t.f->'originalBlobSha'='null'::jsonb then null else t.f->>'originalBlobSha' end,
         t.f->>'newBlobSha',t.f->>'contentDigest'
       from jsonb_array_elements(p_payload->'files') with ordinality as t(f,ord);
   exception when check_violation or unique_violation or not_null_violation then return null;
   end;
   return jsonb_build_object('ok',true);
 elsif p_action='staged' then
   if j.state='staged' then return case when p_payload=j.result then jsonb_build_object('ok',true) else null end; end if;
   if jsonb_typeof(p_payload) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_payload) k where k not in ('runId','repo','projectRef','branch','commit','baseSha','files','provider','model','creditReceiptId','status','testsVerified','deploymentVerified','readyToMerge'))
     or j.state<>'planned' or j.base_sha is null or j.branch is null
     or not exists(select 1 from public.invicta_general_job_files f where f.run_id=j.run_id)
     or p_payload->>'runId' is distinct from j.run_id::text or p_payload->>'repo' is distinct from j.scope->>'repo'
     or p_payload->>'projectRef' is distinct from j.scope->>'project_ref'
     or p_payload->>'branch' is distinct from j.branch or p_payload->>'baseSha' is distinct from j.base_sha
     or p_payload->>'creditReceiptId' is distinct from j.credit_receipt_id::text
     or p_payload->>'provider' is distinct from v_provider or p_payload->>'model' is distinct from v_model
     or coalesce(p_payload->>'commit','') !~ '^[a-f0-9]{40}$'
     or p_payload->>'status' is distinct from 'general_staged'
     or p_payload->>'testsVerified' is distinct from 'false' or p_payload->>'deploymentVerified' is distinct from 'false'
     or p_payload->>'readyToMerge' is distinct from 'false'
     or jsonb_typeof(p_payload->'files') is distinct from 'array'
     or jsonb_array_length(p_payload->'files') <> (select count(*) from public.invicta_general_job_files f where f.run_id=j.run_id)
     or exists(select 1 from jsonb_array_elements(p_payload->'files') pf where
       jsonb_typeof(pf) is distinct from 'object'
       or exists(select 1 from jsonb_object_keys(pf) k where k not in ('path','blobSha'))
       or not exists(select 1 from public.invicta_general_job_files cf
         where cf.run_id=j.run_id and cf.path=pf->>'path' and cf.new_blob_sha=pf->>'blobSha')) then return null; end if;
   update public.invicta_general_job_files f set staged_blob_sha=s.blob_sha,state='staged',updated_at=statement_timestamp()
     from (select e->>'path' as s_path, e->>'blobSha' as blob_sha from jsonb_array_elements(p_payload->'files') e) s
     where f.run_id=j.run_id and f.path=s.s_path;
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
   select jsonb_build_object('runId',j.run_id,'ownerId',j.owner_id,'repo',j.scope->>'repo','projectRef',j.scope->>'project_ref',
     'baseSha',j.base_sha,'branch',j.branch,
     'files',coalesce((select jsonb_agg(jsonb_build_object('path',f.path,'action',f.action,'source',f.source,
       'originalBlobSha',f.original_blob_sha,'newBlobSha',f.new_blob_sha,'contentDigest',f.content_digest) order by f.ordinal)
       from public.invicta_general_job_files f where f.run_id=j.run_id),'[]'::jsonb),
     'inference',j.model_receipt,'creditReceiptId',j.credit_receipt_id) into v_checkpoint;
   update public.studio_run_steps set status='verified',completed_at=statement_timestamp(),updated_at=statement_timestamp(),
     output=case input->>'plan_step_id' when 'plan' then v_checkpoint
       when 'build' then jsonb_build_object('branch',p_payload->>'branch','commit',p_payload->>'commit','baseSha',p_payload->>'baseSha')
       else p_payload end,
     evidence=case input->>'plan_step_id'
       when 'plan' then jsonb_build_array(v_checkpoint)
       when 'build' then jsonb_build_array(jsonb_build_object('branch',p_payload->>'branch','commit',p_payload->>'commit','baseSha',p_payload->>'baseSha'))
       else jsonb_build_array(p_payload) end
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
$function$;
