import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const migration = name => readFileSync(new URL('../../supabase/migrations/'+name+'.sql',import.meta.url),'utf8');
const repairA='00000000-0000-4000-8000-000000000001';
const repairB='00000000-0000-4000-8000-000000000002';
const owner='00000000-0000-4000-8000-000000000003';
const specs=['ELLIE','LIZZY','ZORA'].map(lane=>({lane,title:lane,command:'review'}));

test('core dispatch atomically claims the run, phase, crew, and guard; expired claims reconcile without replay',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`
   create role anon; create role authenticated; create role service_role;
   create table public.paris_code_repairs (
    id uuid primary key, actor_id uuid not null, status text not null default 'queued',
    priority boolean not null default false, goal text not null default 'repair',
    source_job_id uuid, worker_lease_until timestamptz, transition_guard jsonb,
    release_sha text, workflow_run_id bigint, dispatched_at timestamptz,
    updated_at timestamptz not null default now(), attempt_count integer not null default 0,
    error_code text, candidate jsonb, verification jsonb, attempt_history jsonb default '[]',
    constraint paris_code_repairs_attempt_count_check check(attempt_count between 0 and 2)
   );
   create table public.paris_execution_runs(run_id bigint primary key,repair_id uuid not null);
   create table public.ai_tasks(id uuid primary key default gen_random_uuid(),agent_type text,
     title text,description text,command text check(command<>'fail-child'),status text,
     correlation_id text unique,user_id uuid,requested_by uuid,max_attempts integer,attempts integer);
  `);
  await db.exec(migration('20261204115500_version_paris_repair_ledger'));
  await db.exec(migration('20261220150000_paris_repair_phase_jobs'));
  await db.exec(migration('20261226073000_paris_inprocess_runs'));
  await db.exec(migration('20261226151000_paris_atomic_core_dispatch'));
  await db.exec(`create trigger paris_execution_guard before insert or update on public.paris_code_repairs
    for each row execute function public.guard_paris_execution()`);
  await db.query('insert into paris_code_repairs(id,actor_id) values($1,$3),($2,$3)',[repairA,repairB,owner]);
  const claim=(id,revision,attempt,crew=specs,capacity=3)=>db.query(
    'select claim_paris_core_dispatch($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb) as receipt',
    [id,revision,attempt,capacity,JSON.stringify(crew),'{}','{}']).then(result=>result.rows[0].receipt);
  const counts=async()=> (await db.query(`select (select count(*)::int from paris_inprocess_runs) as runs,
   (select count(*)::int from paris_repair_phase_jobs) as phases,(select count(*)::int from ai_tasks) as tasks`)).rows[0];
  const read=async id=>(await db.query('select * from paris_code_repairs where id=$1',[id])).rows[0];
  const original=await read(repairA);
  await assert.rejects(claim(repairA,original.ledger_revision,0,[...specs.slice(0,2),{...specs[2],command:'fail-child'}]),/check constraint/);
  assert.deepEqual(await counts(),{runs:0,phases:0,tasks:0});
  assert.equal((await read(repairA)).status,'queued');
  const receipt=await claim(repairA,original.ledger_revision,0);
  assert.equal(receipt.state,'claimed');
  assert.deepEqual(await counts(),{runs:1,phases:1,tasks:3});
  const row=await read(repairA);
  assert.equal(row.status,'dispatched');assert.equal(row.attempt_count,1);
  assert.equal(row.verification.inProcessRunId,receipt.runId);
  assert.equal(Object.keys(row.verification.crewTasks).filter(k=>specs.some(s=>s.lane===k)).length,3);
  assert.equal(row.attempt_history.at(-1).event,'crew-joint-claim');
  assert.ok(new Date(row.worker_lease_until)>new Date());
  assert.equal((await claim(repairA,original.ledger_revision,0)).state,'stale');
  const b=await read(repairB);
  assert.equal((await claim(repairB,b.ledger_revision,0,specs,1)).state,'capacity');
  assert.deepEqual(await counts(),{runs:1,phases:1,tasks:3});
  const recover=async(id,revision,attempt,updated,expired)=>(await db.query(
    'select reconcile_paris_unbound_dispatch($1,$2,$3,$4,$5) as state',[id,revision,attempt,updated,expired])).rows[0].state;
  assert.equal(await recover(repairA,row.ledger_revision,1,row.updated_at,false),'waiting');
  assert.equal(await recover(repairA,row.ledger_revision,1,row.updated_at,true),'waiting');
  // A different run cannot claim this leased repair.
  const bind=(runId,revision)=>db.query(`update paris_code_repairs set
    transition_guard=jsonb_build_object('id',id,'revision',$2::bigint,'from','dispatched','run',null,'kind','worker','claim',$1::bigint),
    status='patching',workflow_run_id=$1 where id=$3`,[runId,revision,repairA]);
  await assert.rejects(bind(receipt.runId+1,row.ledger_revision),/PARIS_STALE_RUN/);
  await bind(receipt.runId,row.ledger_revision);
  const bound=await read(repairA);
  assert.equal(bound.status,'patching');
  // Existing worker ownership permits append-only in-process checkpoint evidence.
  await db.query(`update paris_code_repairs set verification=verification||'{"checkpoint1":{"landed":false}}',
    transition_guard=jsonb_build_object('id',id,'revision',ledger_revision,'from',status,'run',workflow_run_id,'kind','worker')
    where id=$1`,[repairA]);
  assert.equal((await read(repairA)).verification.checkpoint1.landed,false);
  await assert.rejects(db.query(`update paris_code_repairs set verification=verification||'{"protectedMerge":true}',
    transition_guard=jsonb_build_object('id',id,'revision',ledger_revision,'from',status,'run',workflow_run_id,'kind','worker') where id=$1`,[repairA]),/PARIS_INVALID_TRANSITION/);
  // Model an expired historical dispatch without a run (only in this isolated database).
  await db.exec('alter table paris_code_repairs disable trigger paris_execution_guard');
  await db.query(`update paris_code_repairs set status='dispatched',priority=true,attempt_count=2,
    worker_lease_until=now()-interval '1 hour',updated_at=now()-interval '1 hour' where id=$1`,[repairB]);
  await db.exec('alter table paris_code_repairs enable trigger paris_execution_guard');
  const expired=await read(repairB);
  assert.equal(await recover(repairB,expired.ledger_revision-1,2,expired.updated_at,true),'stale');
  assert.equal(await recover(repairB,expired.ledger_revision,2,expired.updated_at,true),'requeued');
  const queued=await read(repairB);
  assert.equal(queued.status,'queued');assert.equal(queued.attempt_count,2);assert.equal(queued.worker_lease_until,null);
  assert.equal(queued.ledger_revision,expired.ledger_revision+2);
  assert.equal(queued.attempt_history.at(-1).retryReason,'owner-priority-redrive');
  assert.equal((await claim(repairB,queued.ledger_revision,2)).state,'claimed');
  assert.equal((await read(repairB)).attempt_count,3);
  assert.deepEqual(await counts(),{runs:2,phases:2,tasks:6});
  for(const signature of ['public.claim_paris_core_dispatch(uuid,bigint,integer,integer,jsonb,jsonb,jsonb)',
    'public.reconcile_paris_unbound_dispatch(uuid,bigint,integer,timestamp with time zone,boolean)']){
   const {rows:[grants]}=await db.query(`select has_function_privilege('anon',$1,'execute') as anon,
    has_function_privilege('authenticated',$1,'execute') as authenticated,has_function_privilege('service_role',$1,'execute') as service`,[signature]);
   assert.deepEqual(grants,{anon:false,authenticated:false,service:true});
  }
 }finally{await db.close()}
});
