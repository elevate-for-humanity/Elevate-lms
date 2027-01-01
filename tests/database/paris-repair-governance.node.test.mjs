import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const migration = name => readFileSync(new URL('../../supabase/migrations/'+name+'.sql',import.meta.url),'utf8');
const repairA='00000000-0000-4000-8000-000000000001';
const repairB='00000000-0000-4000-8000-000000000002';
const owner='00000000-0000-4000-8000-000000000003';
const specs=['ELLIE','LIZZY','ZORA'].map(lane=>({lane,title:lane,command:'review'}));

/** Minimal ledger schema, identical in shape to paris-core-dispatch.node.test.mjs. */
async function setupLedger(db){
 await db.exec(`
  create role anon; create role authenticated; create role service_role;
  create table public.paris_code_repairs (
   id uuid primary key, actor_id uuid not null, status text not null default 'queued',
   priority boolean not null default false, goal text not null default 'repair',
   source_job_id uuid, worker_lease_until timestamptz, transition_guard jsonb,
   release_sha text, workflow_run_id bigint, dispatched_at timestamptz,
   updated_at timestamptz not null default now(), attempt_count integer not null default 0,
   error_code text, candidate jsonb, verification jsonb, attempt_history jsonb default '[]',
   constraint paris_code_repairs_attempt_count_check check(attempt_count between 0 and 3)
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
 await db.exec(migration('20261226190000_paris_no_attempt_ceiling'));
 await db.exec(migration('20261227090000_paris_claim_reconciles_orphaned_runs'));
 await db.exec(migration('20261229140000_paris_guard_proof_diagnostics'));
 await db.exec(`create trigger paris_execution_guard before insert or update on public.paris_code_repairs
   for each row execute function public.guard_paris_execution()`);
}

test('paris_repair_events is append-only, function-mediated, and keyed by the one repair ID',async()=>{
 const db=new PGlite();
 try{
  await db.exec('create role anon; create role authenticated; create role service_role;');
  await db.exec(migration('20261228060000_paris_repair_events'));
  const record=(repair,actor,role,event,payload={})=>db.query(
   'select id,created_at from public.record_paris_repair_event($1,$2,$3,$4,$5::jsonb)',
   [repair,actor,role,event,JSON.stringify(payload)]);
  // The governed sequence for one repair, intake to deploy claim —
  // every entry carries the same repair ID (single-ID continuity).
  await record(repairA,'PARIS','coordination','intake');
  await record(repairA,'PARIS','coordination','claim',{runId:7});
  await record(repairA,'ZORA','verification','lane-assignment',{lane:'ZORA'});
  await record(repairA,'ZORA','verification','lane-verdict',{verdict:'CLEAR'});
  await record(repairA,'ZORA','verification','test-gate-result',{passed:true});
  await record(repairA,'PARIS','coordination','deploy-claimed',{releaseSha:'c'.repeat(40)});
  await record(repairB,'PARIS','coordination','intake');
  const {rows}=await db.query('select repair_id,actor,event from public.read_paris_repair_events($1)',[repairA]);
  assert.deepEqual(rows.map(r=>r.event),['intake','claim','lane-assignment','lane-verdict','test-gate-result','deploy-claimed']);
  assert.ok(rows.every(r=>r.repair_id===repairA));
  // Append-only is enforced by trigger, not by convention.
  await assert.rejects(db.query('update public.paris_repair_events set event=$1 where repair_id=$2',['intake-forged',repairA]),/PARIS_REPAIR_EVENT_APPEND_ONLY/);
  await assert.rejects(db.query('delete from public.paris_repair_events where repair_id=$1',[repairA]),/PARIS_REPAIR_EVENT_APPEND_ONLY/);
  const {rows:[after]}=await db.query('select count(*)::int as n from public.paris_repair_events');
  assert.equal(after.n,7);
  // Posture mirrors paris_execution_runs: no direct table privileges
  // for any client role; the functions are service_role-only.
  for(const signature of ['public.record_paris_repair_event(uuid,text,text,text,jsonb)','public.read_paris_repair_events(uuid,integer)']){
   const {rows:[grants]}=await db.query(`select has_function_privilege('anon',$1,'execute') as anon,
    has_function_privilege('authenticated',$1,'execute') as authenticated,has_function_privilege('service_role',$1,'execute') as service`,[signature]);
   assert.deepEqual(grants,{anon:false,authenticated:false,service:true});
  }
  const {rows:[tableGrants]}=await db.query(`select has_table_privilege('service_role','public.paris_repair_events','insert') as insert_direct,
   has_table_privilege('service_role','public.paris_repair_events','select') as select_direct,
   has_table_privilege('authenticated','public.paris_repair_events','select') as auth_select`);
  assert.deepEqual(tableGrants,{insert_direct:false,select_direct:false,auth_select:false});
  // Field validation is named, not silent.
  await assert.rejects(record(repairA,'','coordination','intake'),/PARIS_REPAIR_EVENT_FIELDS_REQUIRED/);
 }finally{await db.close()}
});

test('lease exclusivity: a second writer is refused while the lease is live',async()=>{
 const db=new PGlite();
 try{
  await setupLedger(db);
  await db.query('insert into paris_code_repairs(id,actor_id) values($1,$2),($3,$2)',[repairA,owner,repairB]);
  const claim=(id,revision,attempt)=>db.query(
   'select claim_paris_core_dispatch($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb) as receipt',
   [id,revision,attempt,3,JSON.stringify(specs),'{}','{}']).then(result=>result.rows[0].receipt);
  const read=async id=>(await db.query('select * from paris_code_repairs where id=$1',[id])).rows[0];
  const counts=async()=>(await db.query(`select (select count(*)::int from paris_inprocess_runs) as runs,
   (select count(*)::int from paris_repair_phase_jobs) as phases,(select count(*)::int from ai_tasks) as tasks`)).rows[0];
  const original=await read(repairA);
  const receipt=await claim(repairA,original.ledger_revision,0);
  assert.equal(receipt.state,'claimed');
  const leased=await read(repairA);
  assert.equal(leased.status,'dispatched');
  assert.ok(new Date(leased.worker_lease_until)>new Date(),'claim sets a live lease');
  // A second claim against the leased repair is refused as stale and
  // creates no second run, phase job, or crew task (no duplicate writer).
  assert.equal((await claim(repairA,original.ledger_revision,0)).state,'stale');
  assert.deepEqual(await counts(),{runs:1,phases:1,tasks:3});
  // Reconciliation agrees the dispatch is still genuinely owned:
  // not-expired returns 'waiting', never a requeue.
  const recover=(id,revision,attempt,updated,expired)=>db.query(
   'select reconcile_paris_unbound_dispatch($1,$2,$3,$4,$5) as state',[id,revision,attempt,updated,expired]).then(r=>r.rows[0].state);
  assert.equal(await recover(repairA,leased.ledger_revision,1,leased.updated_at,false),'waiting');
  assert.equal((await read(repairA)).status,'dispatched');
 }finally{await db.close()}
});

test('lease-expiry reconciliation: an orphaned run on an expired, lease-free repair reconciles at claim (Step 5)',async()=>{
 const db=new PGlite();
 try{
  await setupLedger(db);
  await db.exec(migration('20261228060000_paris_repair_events'));
  await db.query('insert into paris_code_repairs(id,actor_id) values($1,$2)',[repairA,owner]);
  const claim=(id,revision,attempt)=>db.query(
   'select claim_paris_core_dispatch($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb) as receipt',
   [id,revision,attempt,3,JSON.stringify(specs),'{}','{}']).then(result=>result.rows[0].receipt);
  const read=async id=>(await db.query('select * from paris_code_repairs where id=$1',[id])).rows[0];
  const original=await read(repairA);
  const first=await claim(repairA,original.ledger_revision,0);
  assert.equal(first.state,'claimed');
  // Model the orphan: the worker died, its lease expired, and the
  // repair fell back to queued with the run row still in_progress
  // (isolated database only — the guard trigger is disabled to model
  // the state, exactly as the core-dispatch test models expiry).
  await db.exec('alter table paris_code_repairs disable trigger paris_execution_guard');
  await db.query(`update paris_code_repairs set status='queued',worker_lease_until=null,workflow_run_id=null where id=$1`,[repairA]);
  await db.exec('alter table paris_code_repairs enable trigger paris_execution_guard');
  const orphaned=await read(repairA);
  assert.equal(orphaned.status,'queued');assert.equal(orphaned.worker_lease_until,null);
  // The next claim reconciles the dead run instead of refusing
  // forever: the prior run is closed failed with a
  // 'prior-run-reconciled' history entry, and the claim proceeds.
  const second=await claim(repairA,orphaned.ledger_revision,orphaned.attempt_count);
  assert.equal(second.state,'claimed');
  assert.notEqual(second.runId,first.runId);
  const {rows:[priorRun]}=await db.query('select status from paris_inprocess_runs where run_id=$1',[first.runId]);
  assert.equal(priorRun.status,'failed');
  const settled=await read(repairA);
  assert.ok(settled.attempt_history.some(entry=>entry.event==='prior-run-reconciled'),'reconcile is recorded in attempt_history');
  assert.ok(new Date(settled.worker_lease_until)>new Date(),'the reconciled claim holds a fresh live lease');
  // And the governed event log records the reconciled claim under the
  // same repair ID.
  await db.query('select public.record_paris_repair_event($1,$2,$3,$4,$5::jsonb)',
   [repairA,'PARIS','coordination','claim',JSON.stringify({runId:second.runId,reconciledPriorRun:first.runId})]);
  const {rows:events}=await db.query('select event from public.read_paris_repair_events($1)',[repairA]);
  assert.deepEqual(events.map(r=>r.event),['claim']);
 }finally{await db.close()}
});

test('guard proof diagnostics: a complete packet passes first try, and every rejection names its element',async()=>{
 const db=new PGlite();
 try{
  await setupLedger(db);
  await db.exec(migration('20261229020000_paris_repair_duplicate_link'));
  // The reviewed registry pins the guard body this migration
  // installs by the sha256 of pg_proc.prosrc (verifyExecutionGuard
  // in reviewed-stabilization-migrations.mjs). Assert the installed
  // body hashes to the pinned digest, so a pin/body mismatch fails
  // here in CI instead of at the release's final verification.
  const {rows:[installed]}=await db.query(
   `select prosrc from pg_proc where oid=to_regprocedure('public.guard_paris_execution()')`);
  assert.equal(createHash('sha256').update(installed.prosrc,'utf8').digest('hex'),
   '52b399fa7eee1abb714475a8c267163d4c418bdfb9dac8be4f4059c96b8e06a3');
  const survivor='00000000-0000-4000-8000-000000000201';
  const duplicate='00000000-0000-4000-8000-000000000202';
  await db.query('insert into paris_code_repairs(id,actor_id) values($1,$2),($3,$2)',[survivor,owner,duplicate]);
  // Model the rows the Dec 29, 2026 close-and-link wrote against:
  // both verified, both carrying the run that verified them
  // (isolated database only — the guard trigger is disabled to
  // model the state, exactly as the lease-expiry test above
  // models expiry).
  await db.exec('alter table paris_code_repairs disable trigger paris_execution_guard');
  await db.query(`update paris_code_repairs set status='verified',workflow_run_id=424242 where id in ($1,$2)`,[survivor,duplicate]);
  await db.exec('alter table paris_code_repairs enable trigger paris_execution_guard');
  const read=async id=>(await db.query('select * from paris_code_repairs where id=$1',[id])).rows[0];
  const revisionOf=row=>Number(row.ledger_revision);
  // One guarded close-and-link write per call; the probe reports
  // the guard's verdict instead of throwing, so a rejection's
  // message and DETAIL can both be asserted.
  await db.exec(`create or replace function pg_temp.probe_guard(p_id uuid,p_proof jsonb,p_survivor uuid)
   returns table(message text,detail text) language plpgsql as $probe$
   declare v_message text; v_detail text;
   begin
    begin
     update public.paris_code_repairs
        set duplicate_of_repair_id=p_survivor,transition_guard=p_proof
      where id=p_id;
     return query select 'OK'::text,null::text;
    exception when raise_exception then
     get stacked diagnostics v_message=message_text, v_detail=pg_exception_detail;
     return query select v_message,v_detail;
    end;
   end $probe$`);
  const attempt=async proof=>(await db.query(
   'select message,detail from pg_temp.probe_guard($1,$2::jsonb,$3)',
   [duplicate,proof===null?null:JSON.stringify(proof),survivor])).rows[0];
  const row=await read(duplicate);
  // The complete packet — the one the close-and-link's third
  // attempt built — is accepted on the first try.
  const proof={id:duplicate,revision:revisionOf(row),from:'verified',run:424242,kind:'monitor'};
  assert.deepEqual(await attempt(proof),{message:'OK',detail:null});
  const linked=await read(duplicate);
  assert.equal(linked.duplicate_of_repair_id,survivor);
  assert.equal(linked.status,'verified');
  assert.equal(linked.transition_guard,null);
  // The same values in other spellings — string revision, string
  // run, upper-case id — are the same packet and still pass.
  const respelled={id:duplicate.toUpperCase(),revision:String(revisionOf(linked)),from:'verified',run:'424242',kind:'monitor'};
  assert.equal((await attempt(respelled)).message,'OK');
  const fresh=await read(duplicate);
  // The second close-and-link attempt replayed: the packet that
  // omitted 'run' is still refused — but now the refusal names
  // the missing element and the run it expected.
  const refusedRun=await attempt({id:duplicate,revision:revisionOf(fresh),from:'verified',kind:'monitor'});
  assert.equal(refusedRun.message,'PARIS_STALE_EXECUTION');
  assert.match(refusedRun.detail,/element=run expected=424242 supplied=<missing>/);
  // A genuinely stale revision still refuses, and names itself —
  // including in the tolerated numeric spelling, because the
  // tolerance is about the value, not the form.
  const refusedRevision=await attempt({id:duplicate,revision:revisionOf(fresh)-1,from:'verified',run:424242,kind:'monitor'});
  assert.equal(refusedRevision.message,'PARIS_STALE_EXECUTION');
  assert.match(refusedRevision.detail,new RegExp(`element=revision expected=${revisionOf(fresh)} supplied=${revisionOf(fresh)-1}`));
  const refusedSpelled=await attempt({id:duplicate,revision:`${revisionOf(fresh)-1}.0`,from:'verified',run:424242,kind:'monitor'});
  assert.equal(refusedSpelled.message,'PARIS_STALE_EXECUTION');
  // The first close-and-link attempt replayed: no proof at all
  // is refused as a missing proof, not mistaken for a stale one.
  const refusedNone=await attempt(null);
  assert.equal(refusedNone.message,'PARIS_STALE_EXECUTION');
  assert.match(refusedNone.detail,/element=proof supplied=<missing>/);
  // Every refusal left the row exactly as the accepted writes
  // left it: same revision, same link, still verified.
  const after=await read(duplicate);
  assert.equal(revisionOf(after),revisionOf(fresh));
  assert.equal(after.duplicate_of_repair_id,survivor);
  assert.equal(after.status,'verified');
 }finally{await db.close()}
});
