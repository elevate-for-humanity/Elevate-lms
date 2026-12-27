-- Invicta browser customer job lane (Dec 26, 2026).
--
-- The browser sibling of the general studio lane (20261226220000): a
-- free-form browser goal is executed by the platform's own Studio
-- browser machinery — the isolated CDP Chromium worker service
-- (services/studio-browser), the canonical browser planner
-- (lib/devstudio/browser-planner.ts) and a browser.execute ai_task
-- bound to the run, whose persisted checkpoints the Invicta live feed
-- already reads. Nothing here invents a browser engine; this migration
-- is only the lane's ledger and its atomic admission/settlement
-- contract, exactly as the candidate and general ledgers are.
--
-- A browser job never touches the customer's repository or Supabase
-- project, so admission does NOT require a connected workspace (the
-- Dec 26, 2026 point-of-need ruling: connections are asked for only
-- by the jobs that genuinely need them). The scope records the owner
-- and, when one exists, their workspace id for correlation only.
--
-- Admission is atomic: canonical Studio graph, scoped job ledger row
-- and the credit wallet debit/ledger entry are created in one
-- transaction. The price is the credit policy's flat browser_job rate
-- (lib/invicta/credit-policy.ts, INVICTA_CREDIT_COSTS.browser_job = 5,
-- confirmed by Elizabeth Dec 26, 2026); owners with an admin role are
-- not charged, mirroring the other lanes.
--
-- Settlement is honest by construction:
--   - 'complete' verifies IN SQL against the bound browser.execute
--     task's own record (status completed, ok receipt, output text,
--     step count, token total, provider and model all read back from
--     ai_tasks) — the worker cannot settle a success the task record
--     does not prove;
--   - 'refund' is provably pre-execution only: from 'reserved' (no
--     execution fence was ever minted) or from 'executing' while no
--     browser session and no task were ever bound to the ledger. Once
--     a session is bound, page actions may have run, so later
--     failures end 'failed' with the named reason recorded — credits
--     are never returned for work that may already have happened;
--   - a browser job never strands non-terminal: every failure path
--     ends in 'refunded' or 'failed' with its reason on the run
--     ledger.
create table if not exists public.invicta_browser_jobs(
  run_id uuid primary key references public.studio_runs(id) on delete restrict,
  owner_id uuid not null references auth.users(id) on delete restrict,
  request_id uuid not null,
  scope jsonb not null,
  goal text not null,
  model_id text not null,
  intensity text not null,
  credit_receipt_id uuid not null references public.user_app_credit_ledger(id) on delete restrict,
  credit_cost integer not null check(credit_cost>=0),
  state text not null default 'reserved' check(state in ('reserved','executing','completed','refunded','failed')),
  execution_id uuid,
  session_id text,
  task_id uuid references public.ai_tasks(id) on delete restrict,
  checkpoint jsonb,
  result jsonb,
  refund_receipt_id uuid references public.user_app_credit_ledger(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(owner_id,request_id)
);
alter table public.invicta_browser_jobs enable row level security;
revoke all on public.invicta_browser_jobs from public,anon,authenticated;
grant select,insert,update on public.invicta_browser_jobs to service_role;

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
  select balance into v_balance from public.user_app_credit_wallets where user_id=p_user_id and app_slug='invicta' for update;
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
      where user_id=p_user_id and app_slug='invicta' returning balance into v_balance;
  end if;
  insert into public.user_app_credit_ledger(user_id,app_slug,operation,credits_delta,balance_after,source,metadata)
    values(p_user_id,'invicta','browser_job',-v_cost,coalesce(v_balance,0),'usage',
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
     evidence=case when input->>'plan_step_id'='verify' then jsonb_build_array(p_payload) else '[]'::jsonb end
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
revoke all on function public.admit_invicta_browser_job_v1(uuid,uuid,text,text,text) from public,anon,authenticated;
revoke all on function public.transition_invicta_browser_job_v1(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.admit_invicta_browser_job_v1(uuid,uuid,text,text,text) to service_role;
grant execute on function public.transition_invicta_browser_job_v1(uuid,uuid,text,jsonb) to service_role;
