-- Successor to 20261204112000 (Jan 2, 2027): carry the own-engine error
-- rename for the atomic studio approval as a new migration instead of
-- an in-place edit of the applied Dec 4 file. Commit 004e92272 edited
-- 20261204112000 in place (and df568553c refreshed its file fingerprint
-- in the PARIS gate), which made a clean replay install a different
-- approve_studio_task_atomic_v1 body (0bc42ffb...) than production
-- actually runs (e134f43d..., the body the gate pins) -- the schema
-- gate correctly failed every release on that drift. The Dec 4 file is
-- restored byte-identical above; this migration re-applies the exact
-- renamed body (identical except the provider-confirmation error name,
-- OPENHANDS_PROVIDER_CONFIRMATION_REQUIRED ->
-- OWN_ENGINE_PROVIDER_CONFIRMATION_REQUIRED, per the owner's Jan 1,
-- 2027 own-engine ruling) through the reviewed successor path, and the
-- gate's own-engine phase pins the resulting body.
create or replace function public.approve_studio_task_atomic_v1(p_task_id uuid, p_reviewer_id uuid)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_task public.ai_tasks%rowtype;
  v_now timestamptz := statement_timestamp();
  v_mode text;
  v_count integer;
begin
  if p_reviewer_id is null then
    raise insufficient_privilege using message = 'STUDIO_TASK_REVIEWER_REQUIRED';
  end if;
  select * into v_task from public.ai_tasks where id = p_task_id for update;
  if not found or v_task.status is distinct from 'awaiting_approval'
    or v_task.approval_status is distinct from 'pending' then
    return null;
  end if;
  -- Provider-owned confirmations cannot authorize a new local dispatch.
  if v_task.tool_name = 'openhands.execute' and v_task.correlation_id like 'paris-repair:%' then
    raise check_violation using message = 'OWN_ENGINE_PROVIDER_CONFIRMATION_REQUIRED';
  end if;

  update public.ai_approvals
  set status = 'approved', approved_by = p_reviewer_id, decided_at = v_now,
      reviewed_by = p_reviewer_id, reviewed_at = v_now
  where task_id = p_task_id and status = 'pending';
  get diagnostics v_count = row_count;
  if v_count = 0 then return null; end if;
  if v_count <> 1 then
    raise check_violation using message = 'STUDIO_TASK_APPROVAL_RECEIPT_AMBIGUOUS';
  end if;

  update public.ai_task_steps set status = 'pending'
  where task_id = p_task_id and status = 'awaiting_approval';

  v_mode := case when v_task.tool_input->>'__executionMode' = 'interactive' then 'queued' else 'planning' end;
  update public.ai_tasks set status = v_mode, requires_approval = false,
    approval_status = 'approved', updated_at = v_now where id = p_task_id;

  insert into public.dev_audit_logs (actor_id, action, resource_type, resource_id, trace_id, metadata)
  values (p_reviewer_id, 'task.approve', 'ai_tasks', p_task_id::text,
    coalesce(v_task.trace_id, v_task.correlation_id), '{}'::jsonb);
  return v_mode;
end;
$$;
revoke all on function public.approve_studio_task_atomic_v1(uuid,uuid) from public, anon, authenticated;
grant execute on function public.approve_studio_task_atomic_v1(uuid,uuid) to service_role;
