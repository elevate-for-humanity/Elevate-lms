-- Disposable PostgreSQL only. All roles and test data roll back.
\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
create role service_role;
create table public.paris_code_repairs(id uuid primary key,actor_id uuid,status text,workflow_run_id bigint,candidate jsonb,verification jsonb,goal text,release_sha text,error_code text,attempt_count int default 0,dispatched_at timestamptz,ledger_revision bigint default 0);
create table public.paris_autopilot_policy(id boolean,enabled boolean,actor_id uuid);
\ir ../../supabase/migrations/20261213112000_paris_execution_lease.sql
\ir ../../supabase/migrations/20261223080000_paris_pilot_defense_removed.sql
do $$
declare
  pilot uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  proof jsonb := jsonb_build_object('id',pilot,'kind','monitor','revision',0,'from','queued','run',null);
  bad jsonb;
begin
  insert into paris_autopilot_policy values(true,true,owner_id,null);
  insert into paris_code_repairs(id,actor_id,status) values(pilot,owner_id,'queued');
  -- Pilot admission removed entirely (owner order, Dec 23, 2026):
  -- with NO pilot pointer set anywhere, a queued repair from the
  -- backlog dispatches directly. Before migration 20261223080000
  -- this update raised PARIS_PILOT_REQUIRED.
  update paris_code_repairs set status='dispatched',attempt_count=1,transition_guard=proof;
  proof := proof || '{"from":"dispatched","kind":"worker","claim":42}';
  update paris_code_repairs set status='patching',workflow_run_id=42,transition_guard=proof;
  -- Worker-run binding (kept fencing): the claim recorded its run.
  if not exists(select from paris_execution_runs where run_id=42 and repair_id=pilot)
    then raise exception 'execution run not recorded'; end if;
  proof := proof || '{"from":"patching","run":42}';
  foreach bad in array array[null::jsonb,proof||'{"run":41}',proof||'{"revision":99}',proof||'{"from":"queued"}'] loop
    begin
      update paris_code_repairs set goal=goal,transition_guard=bad where id=pilot;
      raise exception 'stale write accepted';
    exception when raise_exception then if sqlerrm <> 'PARIS_STALE_EXECUTION' then raise; end if; end;
  end loop;
  begin
    update paris_code_repairs set status='verified',transition_guard=proof;
    raise exception 'invalid transition accepted';
  exception when raise_exception then if sqlerrm <> 'PARIS_INVALID_TRANSITION' then raise; end if; end;
  update paris_code_repairs set candidate='{}',transition_guard=proof;
  if exists(select from paris_code_repairs where transition_guard is not null) then raise exception 'proof retained'; end if;
  alter table paris_code_repairs disable trigger paris_execution_guard;
  update paris_code_repairs set worker_lease_until=now()-interval '1 second';
  alter table paris_code_repairs enable trigger paris_execution_guard;
  begin
    update paris_code_repairs set candidate=null,transition_guard=proof;
    raise exception 'expired lease accepted';
  exception when raise_exception then if sqlerrm <> 'PARIS_LEASE_REQUIRED' then raise; end if; end;
end $$;
rollback;
