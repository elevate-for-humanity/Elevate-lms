-- Expiry is absence of a timely response, not proof dispatch failed.
alter table public.ai_tasks
  add column if not exists execution_token uuid,
  add column if not exists dispatch_recovery jsonb,
  add column if not exists dispatch_recovery_checked_at timestamptz;
create or replace function public.note_original_studio_dispatch_expiry_v1(
  p_task_id uuid, p_attempt integer, p_started_at timestamptz, p_execution_token uuid, p_cutoff timestamptz,
  p_owned_repair_fingerprint text default null
) returns boolean
language plpgsql
set search_path=''
as $$
declare
  v_task public.ai_tasks%rowtype;
  v_repair public.paris_code_repairs%rowtype;
  v_evidence jsonb;
begin
  select * into v_task from public.ai_tasks where id=p_task_id for update;
  if not found or v_task.status is distinct from 'running'
    or v_task.attempts is distinct from p_attempt or v_task.started_at is distinct from p_started_at
    or p_execution_token is null or v_task.execution_token is distinct from p_execution_token
    or v_task.tool_input->'__studioBoundBeforeDispatch' is distinct from 'true'::jsonb
    or p_attempt is null or p_attempt < 1 or p_started_at is null
    or p_cutoff is null or p_started_at >= p_cutoff or p_cutoff > statement_timestamp() then
    return false;
  end if;
  if v_task.tool_name='studio.engineering.execute' and p_owned_repair_fingerprint is not null
    and left(p_owned_repair_fingerprint,length('studio-openhands:' || v_task.user_id::text || ':'))
      = 'studio-openhands:' || v_task.user_id::text || ':' then
    select * into v_repair from public.paris_code_repairs
      where fingerprint=p_owned_repair_fingerprint and actor_id=v_task.user_id;
  end if;
  if v_repair.id is not null then
    v_evidence:=jsonb_build_object('state','original_receipt_found','attempt',p_attempt,
      'repair_id',v_repair.id,'repair_status',v_repair.status,'receipt_updated_at',v_repair.updated_at);
  else
    -- A lookup miss is not authorization to queue a second operation.
    v_evidence:=jsonb_build_object('state','awaiting_original_receipt','attempt',p_attempt);
  end if;
  update public.ai_tasks set dispatch_recovery=v_evidence,
    dispatch_recovery_checked_at=statement_timestamp() where id=p_task_id;
  return v_task.dispatch_recovery is distinct from v_evidence;
end;
$$;
revoke all on function public.note_original_studio_dispatch_expiry_v1(uuid,integer,timestamptz,uuid,timestamptz,text)
  from public,anon,authenticated;
grant execute on function public.note_original_studio_dispatch_expiry_v1(uuid,integer,timestamptz,uuid,timestamptz,text)
  to service_role;
