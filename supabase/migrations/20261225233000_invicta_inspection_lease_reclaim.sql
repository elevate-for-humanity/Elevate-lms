-- Invicta workspace inspection lease cure (Dec 25, 2026).
--
-- Root cause of the wedged founding-offer inspection: the claim RPC
-- minted a 2-minute lease and the worker's only settle path refused
-- any finish after expiry -- silently. A drain pass claimed the
-- 2026-12-25 22:43Z run at 23:11:27Z inside the shared 60-second
-- drain request; the settle never landed, the lease expired at
-- 23:13:27Z, and nothing recorded the attempt's fate or revisited
-- the run, so the inspection sat 'executing' forever -- and because
-- the step drain selected inspections oldest-first with a limit of
-- one, every later inspection queued behind it. No inspection has
-- ever completed.
--
-- This migration applies the platform's PARIS lease cure (migration
-- 20261225210000: heartbeat + reclaimer + the failure recorded on
-- the row) to the inspection claim:
--   * heartbeat_invicta_workspace_inspection_v1 -- the worker renews
--     its live lease while the provider read runs, so an expired
--     lease means a dead worker, never a slow one. A heartbeat
--     cannot resurrect an expired lease.
--   * claim (replaced) -- re-claiming an expired claim first writes
--     the expired attempt onto the run's ledger
--     (step.lease_expired / INVICTA_INSPECTION_CLAIM_EXPIRED) before
--     the new claim overwrites the lease. The claim remains the
--     reclaimer: scope re-verified, retry limit still fails the run
--     forward with its reason recorded.
--   * finish (replaced) -- a token-matched settle that arrives after
--     its lease expired is still refused (fencing is unchanged: it
--     cannot write results over a newer claim), but the refusal is
--     now recorded on the run (step.lease_expired /
--     INVICTA_INSPECTION_SETTLE_AFTER_LEASE_EXPIRY) instead of
--     returning false into the void.
-- The drain-side half of the cure (the single-inspection selection
-- limit that let one wedged run starve the queue) lands with this
-- migration in lib/devstudio/studio-step-drain.ts.

create or replace function public.heartbeat_invicta_workspace_inspection_v1(p_run_id uuid, p_token uuid)
returns boolean language plpgsql set search_path='' as $$
declare
  s public.studio_run_steps%rowtype;
begin
  select * into s from public.studio_run_steps
    where run_id=p_run_id and input->>'plan_step_id'='scope-readback' for update;
  if not found or s.status<>'running' or p_token is null
    or s.output->>'lease_token_hash' is distinct from encode(sha256(convert_to(p_token::text,'UTF8')),'hex')
    or (s.output->>'lease_expires_at')::timestamptz <= statement_timestamp() then return false; end if;
  update public.studio_run_steps
    set output=jsonb_set(output,'{lease_expires_at}',to_jsonb(statement_timestamp()+interval '2 minutes')),
      updated_at=statement_timestamp()
    where id=s.id;
  return true;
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
  if s.status='running' then
    -- Reclaimer record (PARIS lease pattern, Dec 25 2026): the previous
    -- claim's lease expired with no settle recorded -- its worker died
    -- or its request was killed mid-read. That fate is written on the
    -- run's ledger before the new claim overwrites the lease, so an
    -- expired attempt is never silently replaced.
    insert into public.studio_run_events(run_id,step_id,event_type,level,message,payload)
      values(r.id,s.id,'step.lease_expired','warning',
        'Workspace inspection claim lease expired before the worker settled; the expired attempt is recorded and the inspection is re-claimed',
        jsonb_build_object('reason','INVICTA_INSPECTION_CLAIM_EXPIRED','attempt',s.attempts,
          'lease_expired_at',s.output->>'lease_expires_at'));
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
    then return false; end if;
  if (s.output->>'lease_expires_at')::timestamptz <= statement_timestamp() then
    -- Late settle (PARIS lease pattern, Dec 25 2026): the fencing
    -- refusal stands -- a worker whose lease expired cannot write
    -- results over a newer claim -- but the refusal is recorded on
    -- the run instead of vanishing, so the expired attempt's fate is
    -- on the record and the re-claim that follows has its reason.
    insert into public.studio_run_events(run_id,step_id,event_type,level,message,payload)
      values(r.id,s.id,'step.lease_expired','warning',
        'Workspace inspection worker reported after its claim lease expired; the late settle was refused and recorded, and the inspection will be re-claimed',
        jsonb_build_object('reason','INVICTA_INSPECTION_SETTLE_AFTER_LEASE_EXPIRY',
          'lease_expired_at',s.output->>'lease_expires_at'));
    return false;
  end if;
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

revoke all on function public.heartbeat_invicta_workspace_inspection_v1(uuid,uuid) from public,anon,authenticated;
grant execute on function public.heartbeat_invicta_workspace_inspection_v1(uuid,uuid) to service_role;
