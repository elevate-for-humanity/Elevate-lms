import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

// Machinery-finish Item 5 (Dec 31, 2026): the in-process validator's
// own progress records must be admissible under guard_paris_execution.
// Proof repair 6c9d2907-7997-4ad2-b3df-a7b3b2b4b331 landed crew
// convergence and built a candidate, then its first pending-CI wait
// stamp (verification.inProcessValidationWait) was rejected with
// PARIS_INVALID_TRANSITION because the guard's in-process evidence leg
// whitelisted only checkpoint1, crewConvergence, inProcessPullRequest,
// inProcessValidation and crewDissent. Migration 20261231120000 admits
// the three Dec-30 validation keys (inProcessValidationWait,
// inProcessCiRerun, inProcessRebase) and a candidate change only in
// the exact rebase shape those writes carry. This test runs the real
// migration chain and the real claim, then drives the validator's
// actual write sequence (each with its transition_guard proof, exactly
// as updateOwnedRepair sends it) against the guard.

const migration = name => readFileSync(new URL('../../supabase/migrations/'+name+'.sql',import.meta.url),'utf8');
const repair='00000000-0000-4000-8000-0000000000a1';
const owner='00000000-0000-4000-8000-0000000000a3';
const specs=['ELLIE','LIZZY','ZORA'].map(lane=>({lane,title:lane,command:'review'}));
const BASE='b'.repeat(40), HEAD='c'.repeat(40), HEAD2='d'.repeat(40), BASE2='e'.repeat(40), HEAD3='f'.repeat(40);
const candidate=(base,head)=>({branch:{name:'studio/fixture-branch',sha:head},base_sha:base,
  changedFiles:['src/admin/pages/InstallPhone.tsx'],release:{status:'pending-validation'}});

test('in-process validation evidence writes are admitted; rebase abuse still rejects',async()=>{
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
  await db.exec(migration('20261229140000_paris_guard_proof_diagnostics'));
  await db.exec(migration('20261231120000_paris_inprocess_validation_evidence'));
  await db.exec(`create trigger paris_execution_guard before insert or update on public.paris_code_repairs
    for each row execute function public.guard_paris_execution()`);
  await db.query('insert into paris_code_repairs(id,actor_id) values($1,$2)',[repair,owner]);
  const read=async()=>(await db.query('select * from paris_code_repairs where id=$1',[repair])).rows[0];
  const before=await read();
  const receipt=(await db.query(
    'select claim_paris_core_dispatch($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb) as receipt',
    [repair,before.ledger_revision,0,3,JSON.stringify(specs),'{}','{}'])).rows[0].receipt;
  assert.equal(receipt.state,'claimed');
  const runId=Number(receipt.runId);

  // Bind the run: dispatched -> patching (the claim write prepare performs).
  {
    const r=await read();
    await db.query(`update paris_code_repairs set
      transition_guard=jsonb_build_object('id',id,'revision',$2::bigint,'from','dispatched','run',null,'kind','worker','claim',$1::bigint),
      status='patching', workflow_run_id=$1 where id=$3`,[runId,r.ledger_revision,repair]);
  }
  // Prepare's final write: patching -> validating with the completed candidate.
  {
    const r=await read();
    await db.query(`update paris_code_repairs set
      transition_guard=jsonb_build_object('id',id,'revision',$2::bigint,'from','patching','run',$1::bigint,'kind','worker'),
      status='validating', candidate=$3::jsonb where id=$4`,
      [runId,r.ledger_revision,JSON.stringify(candidate(BASE,HEAD)),repair]);
  }
  const validating=await read();
  assert.equal(validating.status,'validating');

  // Every validator write carries the ownership proof, as
  // updateOwnedRepair sends it.
  const workerWrite=async(setSql,params=[])=>{
    const r=await read();
    const guard=JSON.stringify({id:r.id,run:runId,revision:r.ledger_revision,from:r.status,kind:'worker'});
    await db.query(`update paris_code_repairs set transition_guard=$1::jsonb, ${setSql} where id=$2`,
      [guard,repair,...params]);
    return read();
  };

  // The writes the validator makes, in order. Before the fix, the
  // second one was rejected with PARIS_INVALID_TRANSITION and the
  // drive died before any CI verdict could land.
  await workerWrite(`verification = verification || '{"inProcessPullRequest":{"number":3533,"headSha":"${HEAD}"}}'::jsonb`);
  const afterWait=await workerWrite(`verification = verification || '{"inProcessValidationWait":{"forHead":"${HEAD}","reason":"ci_pending","attempts":1}}'::jsonb`);
  assert.equal(afterWait.verification.inProcessValidationWait.reason,'ci_pending');
  const afterRerun=await workerWrite(`verification = verification || '{"inProcessCiRerun":{"forHead":"${HEAD}","attempts":1}}'::jsonb`);
  assert.equal(afterRerun.verification.inProcessCiRerun.attempts,1);
  // The stale-base rebase: candidate base/head replaced, the rebase
  // record riding the same write.
  const afterRebase=await workerWrite('candidate=$3::jsonb, verification=$4::jsonb',[
    JSON.stringify(candidate(BASE2,HEAD2)),
    JSON.stringify({...afterRerun.verification,
      inProcessRebase:{fromBase:BASE,toBase:BASE2,forHead:HEAD2,at:'2026-12-31T06:50:00.000Z'}})]);
  assert.equal(afterRebase.candidate.base_sha,BASE2);
  assert.equal(afterRebase.candidate.branch.sha,HEAD2);
  // The verdict receipt stays admissible after the rebase.
  const afterVerdict=await workerWrite(`verification = verification || '{"inProcessValidation":{"status":"passed","forHead":"${HEAD2}"}}'::jsonb`);
  assert.equal(afterVerdict.verification.inProcessValidation.status,'passed');

  // Abuse cases: the rebase shape is exact, not a general candidate
  // door. Each of these must still reject with PARIS_INVALID_TRANSITION.
  const cur=await read();
  const rejects=async(promise,label)=>{
    await assert.rejects(promise,/PARIS_INVALID_TRANSITION/,label);
  };
  // (a) candidate head moves with no rebase record at all.
  await rejects(workerWrite('candidate=$3::jsonb',[JSON.stringify(candidate(BASE2,HEAD3))]),'head move without record');
  // (b) rebase record disagrees with the candidate it rides with.
  await rejects(workerWrite('candidate=$3::jsonb, verification=$4::jsonb',[
    JSON.stringify(candidate(BASE,HEAD3)),
    JSON.stringify({...cur.verification,
      inProcessRebase:{fromBase:BASE2,toBase:BASE,forHead:HEAD2,at:'2026-12-31T07:00:00.000Z'}})]),'record forHead mismatch');
  // (c) branch rename, even with an otherwise matching record.
  const renamed=candidate(BASE,HEAD3); renamed.branch.name='studio/other-branch';
  await rejects(workerWrite('candidate=$3::jsonb, verification=$4::jsonb',[
    JSON.stringify(renamed),
    JSON.stringify({...cur.verification,
      inProcessRebase:{fromBase:BASE2,toBase:BASE,forHead:HEAD3,at:'2026-12-31T07:00:00.000Z'}})]),'branch rename');
  // (d) rebase smuggling a protectedMerge flag into the candidate.
  const smuggled=candidate(BASE,HEAD3); smuggled.release.protectedMerge='true';
  await rejects(workerWrite('candidate=$3::jsonb, verification=$4::jsonb',[
    JSON.stringify(smuggled),
    JSON.stringify({...cur.verification,
      inProcessRebase:{fromBase:BASE2,toBase:BASE,forHead:HEAD3,at:'2026-12-31T07:00:00.000Z'}})]),'protectedMerge smuggle');
  // (e) a verification key outside the evidence whitelist.
  await rejects(workerWrite(`verification = verification || '{"autoAdvanceGate":{"gate":"x"}}'::jsonb`),'unlisted verification key');
  // The row is untouched by every rejected write.
  const afterAbuse=await read();
  assert.equal(afterAbuse.candidate.branch.sha,HEAD2);
  assert.equal(afterAbuse.candidate.base_sha,BASE2);

  // The blocked settle (Item 1's drive-error path) still rides its leg.
  {
    const r=await read();
    const guard=JSON.stringify({id:r.id,run:r.workflow_run_id,revision:r.ledger_revision,from:r.status,kind:'monitor'});
    const ver={...(r.verification??{}),driveError:{code:'PARIS_INVALID_TRANSITION',runId,resumable:false,at:'2026-12-31T07:05:00.000Z'}};
    await db.query(`update paris_code_repairs set transition_guard=$1::jsonb, status='blocked',
      error_code='PARIS_INVALID_TRANSITION', verification=$2::jsonb where id=$3`,
      [guard,JSON.stringify(ver),repair]);
  }
  assert.equal((await read()).status,'blocked');
 } finally { await db.close(); }
});
