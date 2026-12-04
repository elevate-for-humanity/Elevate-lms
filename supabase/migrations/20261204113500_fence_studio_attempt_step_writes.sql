-- Step projections cannot overwrite the output of a newer task attempt.
create or replace function public.write_studio_attempt_step_v1(
  p_task_id uuid, p_step_id uuid, p_attempt integer, p_started_at timestamptz, p_execution_token uuid, p_patch jsonb
) returns boolean
language plpgsql
set search_path=''
as $$
declare
  x public.ai_task_steps%rowtype;
begin
  perform 1 from public.ai_tasks
    where id=p_task_id and status='running' and attempts=p_attempt and started_at=p_started_at
      and execution_token=p_execution_token
    for update;
  if not found then return false; end if;
  x:=jsonb_populate_record(null::public.ai_task_steps,p_patch);
  update public.ai_task_steps as s set
    status=case when p_patch?'status' then x.status else s.status end,
    started_at=case when p_patch?'started_at' then x.started_at else s.started_at end,
    completed_at=case when p_patch?'completed_at' then x.completed_at else s.completed_at end,
    output=case when p_patch?'output' then x.output else s.output end,
    output_json=case when p_patch?'output_json' then x.output_json else s.output_json end,
    error_message=case when p_patch?'error_message' then x.error_message else s.error_message end
  where s.id=p_step_id and s.task_id=p_task_id;
  return found;
end;
$$;
revoke all on function public.write_studio_attempt_step_v1(uuid,uuid,integer,timestamptz,uuid,jsonb)
  from public,anon,authenticated;
grant execute on function public.write_studio_attempt_step_v1(uuid,uuid,integer,timestamptz,uuid,jsonb)
  to service_role;
