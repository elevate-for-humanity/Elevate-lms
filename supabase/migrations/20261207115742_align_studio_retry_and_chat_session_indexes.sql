begin;

-- Failed and approval-required audit attempts may share a downstream dispatch
-- key. Retain uniqueness for the completed operation.
create unique index if not exists ai_tool_runs_idempotency_unique
  on public.ai_tool_runs(idempotency_key)
  where idempotency_key is not null and status = 'completed';
drop index if exists public.ai_tool_runs_idempotency_uq;

-- Production already has a primary key. A database replayed from the baseline
-- also needs a non-partial unique ID for ON CONFLICT (id).
do $$
begin
  if not exists (
    select 1 from pg_index i
    join pg_attribute a on a.attrelid = i.indrelid and a.attname = 'id'
    where i.indrelid = 'public.ai_chat_sessions'::regclass
      and i.indisunique and i.indisvalid and i.indisready and i.indimmediate
      and i.indpred is null and i.indnkeyatts = 1 and i.indkey[0] = a.attnum
  ) then
    alter table public.ai_chat_sessions add unique (id);
  end if;
end;
$$;

commit;
