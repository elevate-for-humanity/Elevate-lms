-- Invicta browser job WORK tier (Dec 27, 2026).
--
-- The transacting tier of the browser customer job lane
-- (20261226240000): under the customer's own instruction a browser
-- job may sign in with a login from the customer's vault, fill in
-- forms, and submit them on outside sites. The tier is a property
-- of the job, recorded at admission beside the lane's ledger:
--
--   tier         'browse' (the lane's original read-only behavior)
--                or 'work' (the transacting tier). Defaults to
--                'browse', so every row admitted before this
--                migration — and every row the still-live v1 admit
--                writes — is a browse job, truthfully.
--   vault_item_id  the customer's own invicta_customer_vault_items
--                row (kind 'login') the job may sign in with, or
--                null. Set only by the v2 admission, only for the
--                work tier, and validated in SQL to belong to the
--                job's owner — the executor trusts the row because
--                nothing else can write it. ON DELETE SET NULL: a
--                customer deleting the login retires the job's
--                sign-in ability with it.
--
-- Admission v2 is the v1 contract plus the tier: same atomic graph
-- + ledger + credit debit, same flat browser_job rate, same
-- idempotency — the duplicate comparison now also covers tier and
-- vault item, so a request id can never be replayed across tiers.
-- v1 stays in place for the build currently live in production;
-- it admits browse jobs exactly as before (the new columns take
-- their defaults on its inserts).
--
-- Nothing here changes settlement: the transition contract
-- (complete verified against the bound task record, refund only
-- pre-execution, named failures) is untouched. A work job that
-- reaches a purchase or payment step does not settle at all — the
-- executor parks it at its task checkpoint (still 'executing')
-- for the customer's own per-step confirmation, a rule no
-- permission in the catalog can waive.
alter table public.invicta_browser_jobs
  add column if not exists tier text not null default 'browse'
    check (tier in ('browse','work'));
alter table public.invicta_browser_jobs
  add column if not exists vault_item_id uuid
    references public.invicta_customer_vault_items(id) on delete set null;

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
  select balance into v_balance from public.user_app_credit_wallets where user_id=p_user_id and app_slug='invicta' for update;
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
      where user_id=p_user_id and app_slug='invicta' returning balance into v_balance;
  end if;
  insert into public.user_app_credit_ledger(user_id,app_slug,operation,credits_delta,balance_after,source,metadata)
    values(p_user_id,'invicta','browser_job',-v_cost,coalesce(v_balance,0),'usage',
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
revoke all on function public.admit_invicta_browser_job_v2(uuid,uuid,text,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.admit_invicta_browser_job_v2(uuid,uuid,text,text,text,text,uuid) to service_role;
