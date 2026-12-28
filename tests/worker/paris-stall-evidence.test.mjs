import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { inFlightRepairTimedOut, stalledRepairDisposition, readStalledRepairRunEvidence, canDispatchParisRepairAttempt } from '../../lib/ai/runtime/code-repair-policy.mjs';

const sha='a'.repeat(40);
const repair={id:'qa-stall',status:'patching',release_sha:null,workflow_run_id:7,updated_at:'2020-01-01T00:00:00Z',attempt_count:1,attempt_history:[],ledger_revision:9};
const released={...repair,status:'deploying',release_sha:sha};
const done=(id)=>({id,head_sha:sha,status:'completed',conclusion:'success',
 path:id===7?'.github/workflows/paris-code-repair.yml':'.github/workflows/release-approved-google-web.yml',
 event:'workflow_dispatch',head_branch:'main',head_repository:{full_name:'elevate-for-humanity/Elevate-lms'}});
const active=(id)=>({...done(id),status:'in_progress',conclusion:null});
const source=readFileSync(new URL('../../lib/ai/runtime/code-repair.ts',import.meta.url),'utf8');
const start=source.indexOf('async function requeueTimedOutRepair(');
const end=source.indexOf('// The claim is authoritative',start);
const compiled=stripTypeScriptTypes(source.slice(start,end));
const guardStart=source.indexOf('function executionGuard(');
const guardEnd=source.indexOf('\n}',guardStart)+2;
const runPredicateStart=source.indexOf('export function isParisInProcessRunId(');
const runPredicateEnd=source.indexOf('\n}',runPredicateStart)+2;
const isParisInProcessRunId=new Function('PARIS_INPROCESS_RUN_ID_FLOOR',
 stripTypeScriptTypes(source.slice(runPredicateStart,runPredicateEnd).replace('export ',''))+';return isParisInProcessRunId;')(9000000000000);
const executionGuard=new Function(stripTypeScriptTypes(source.slice(guardStart,guardEnd))+';return executionGuard;')();
function harness(gh){
 let writes=0;
 const db={from(){return {update(){writes++;return this;},eq(){return this;},select(){return this;},async maybeSingle(){return {data:{id:repair.id},error:null};}}}};
 const run=new Function('hasDurableMainCIObservation','inFlightRepairTimedOut','gh','stalledRepairDisposition','readStalledRepairRunEvidence','executionGuard','isParisInProcessRunId',compiled+';return requeueTimedOutRepair;')(()=>false,inFlightRepairTimedOut,gh,stalledRepairDisposition,readStalledRepairRunEvidence,executionGuard,isParisInProcessRunId);
 return {run:(r=repair)=>run(db,r),writes:()=>writes};
}
test('a second deployment page with an active run is discovered and never authorizes a generic recovery write',async()=>{
 const gh=async path=>path.endsWith('/7')?done(7):!path.endsWith('page=2')?{total_count:101,workflow_runs:Array.from({length:100},(_,i)=>done(i+10))}:{total_count:101,workflow_runs:[active(110)]};
 const runs=await readStalledRepairRunEvidence(released,gh);
 assert.equal(runs.length,102);assert.equal(runs.at(-1).status,'in_progress');
 assert.equal(stalledRepairDisposition(released,runs).action,'wait');
 const h=harness(gh);assert.equal(await h.run(released),false);assert.equal(h.writes(),0);
});
test('a terminal pre-release run authorizes exactly one guarded escalation update for a worker-owned repair, but a terminal release never does',async()=>{
 const gh=async path=>path.endsWith('/7')?done(7):{total_count:1,workflow_runs:[done(9)]};
 const h=harness(gh);
 assert.equal(await h.run(),'escalated');assert.equal(h.writes(),1);
 const runs=await readStalledRepairRunEvidence(released,gh);
 assert.equal(runs.length,2);assert.equal(stalledRepairDisposition(released,runs).action,'wait');
 const releaseHarness=harness(gh);assert.equal(await releaseHarness.run(released),false);assert.equal(releaseHarness.writes(),0);
});
for(const [name,gh] of [
 ['missing exact run',async()=>{throw Error('PARIS_GITHUB_HTTP_404');}],
 ['mismatched exact run',async()=>done(8)],
 ['missing deployment list',async p=>p.endsWith('/7')?done(7):{}],
 ['empty deployment inventory',async p=>p.endsWith('/7')?done(7):{total_count:0,workflow_runs:[]}],
 ['cross-sha inventory',async p=>p.endsWith('/7')?done(7):{total_count:1,workflow_runs:[{...done(9),head_sha:'b'.repeat(40)}]}],
 ['duplicate deployment IDs',async p=>p.endsWith('/7')?done(7):{total_count:2,workflow_runs:[done(9),done(9)]}],
 ['truncated deployment inventory',async p=>p.endsWith('/7')?done(7):{total_count:2,workflow_runs:!p.endsWith('page=2')?[done(9)]:[]}],
 ['wrong exact workflow',async()=>({...done(7),path:'.github/workflows/ci.yml'})],
 ['wrong exact repository',async()=>({...done(7),head_repository:{full_name:'example/other'}})],
 ['only CI without a release owner',async p=>p.endsWith('/7')?done(7):{total_count:1,workflow_runs:[{...done(9),path:'.github/workflows/ci.yml'}]}],
 ['missing terminal conclusion',async()=>({...done(7),conclusion:null})],
 ['denied API access',async()=>{throw Error('PARIS_GITHUB_HTTP_403');}]
]){
 test(name+' fails closed before any mutation',async()=>{
  // The deployment evidence reader must still reject incomplete/foreign
  // inventory. The generic sweeper now leaves an existing release to its
  // canonical release reconciler instead of dispatching another patch.
  await assert.rejects(readStalledRepairRunEvidence(released,gh));
  const h=harness(gh);
  const deploymentEvidence=['missing deployment list','empty deployment inventory','cross-sha inventory','duplicate deployment IDs','truncated deployment inventory','only CI without a release owner'].includes(name);
  assert.equal(await h.run(deploymentEvidence?released:repair),deploymentEvidence?false:'deferred');
  assert.equal(h.writes(),0);
 });
}
test('unassociated stalled repair cannot be recovered on empty evidence',async()=>{
 const h=harness(async()=>{throw Error('unexpected request');});
 assert.equal(await h.run({...repair,status:'patching',workflow_run_id:null,release_sha:null}),false);assert.equal(h.writes(),0);
});

test('a terminal inventory never resets an exhausted attempt budget',async()=>{
 const h=harness(async path=>path.endsWith('/7')?done(7):{total_count:1,workflow_runs:[done(9)]});
 assert.equal(await h.run({...repair,attempt_count:3}),'escalated');assert.equal(h.writes(),1);
});
test('an active exact workflow cannot be displaced by terminal deployment results',async()=>{
 const gh=async path=>{
  if(path.endsWith('/7'))return active(7);
  if(path==='/actions/runs/7/jobs?per_page=100')return {total_count:1,jobs:[{id:71,name:'Prepare repair',status:'in_progress',conclusion:null}]};
  return {total_count:1,workflow_runs:[done(9)]};
 };
 const evidence=await readStalledRepairRunEvidence(repair,gh);
 assert.equal(evidence[0].status,'in_progress');
 assert.equal(stalledRepairDisposition(repair,evidence).reason,'RUN_STILL_ACTIVE');
 const h=harness(gh);
 assert.equal(await h.run(),false);assert.equal(h.writes(),0);
});
test('an active exact workflow with an unreadable or partial jobs inventory defers without mutation',async()=>{
 for(const inventory of [{total_count:1,workflow_runs:[done(9)]},{total_count:2,jobs:[{id:71,name:'Prepare repair',status:'in_progress'}]}]){
  const gh=async path=>path.endsWith('/7')?active(7):inventory;
  await assert.rejects(readStalledRepairRunEvidence(repair,gh),/PARIS_STALL_RUN_JOBS_EVIDENCE_INVALID/);
  const h=harness(gh);
  assert.equal(await h.run(),'deferred');assert.equal(h.writes(),0);
 }
});

test('deploying without its exact release SHA never authorizes a recovery update',async()=>{
 const h=harness(async()=>done(7));
 assert.equal(await h.run({...repair,status:'deploying',release_sha:null}),'deferred');
 assert.equal(h.writes(),0);
});
test('a protected merge reservation remains outside generic recovery',async()=>{
 const h=harness(async()=>{throw Error('unexpected GitHub access');});
 assert.equal(await h.run({...repair,status:'validating',verification:{pullRequest:{number:1}}}),false);
 assert.equal(h.writes(),0);
});

test('an unreadable stalled repair cannot abort later rows or fall through to another action',async()=>{
 const calls=[];
 const first={...repair,id:'qa-first',workflow_run_id:7};
 const second={...repair,id:'qa-second',workflow_run_id:8};
 const h=harness(async path=>{
   if(path.endsWith('/7'))throw Error('PARIS_GITHUB_HTTP_404');
   if(path.endsWith('/8'))return {...done(7),id:8};
   return {total_count:1,workflow_runs:[done(9)]};
 });
 const loopStart=source.indexOf(' const deferredStallEvidence:string[]=[];');
 const loopEnd=source.indexOf("  if(repair.status==='validating'&&repair.verification?.pullRequest){",loopStart);
 assert.ok(loopStart>=0&&loopEnd>loopStart);
 const loop=stripTypeScriptTypes(source.slice(loopStart,loopEnd)+'calls.push(repair.id); }');
 const sweep=new Function('active','db','requeueTimedOutRepair','calls',
   'return (async()=>{'+loop+'return deferredStallEvidence;})()');
 assert.deepEqual(await sweep({data:[first,second]},null,(_,row)=>h.run(row),calls),['qa-first']);
 assert.deepEqual(calls,[]);
 assert.equal(first.status,'patching');
 assert.equal(second.status,'blocked');
 assert.equal(h.writes(),1);
});
test('raw evidence reader retains explicit errors and does not silently return empty inventory',async()=>{
 await assert.rejects(readStalledRepairRunEvidence(repair,async()=>{throw Error('PARIS_GITHUB_HTTP_404');}),/PARIS_GITHUB_HTTP_404/);
});

test('stale ledger snapshots cannot recover or escalate even when timestamps match',async()=>{
 const writes=[];
 const db={from(){return {update(){return this;},eq(key,value){writes.push([key,value]);return this;},select(){return this;},async maybeSingle(){
  const revision=writes.find(([key])=>key==='ledger_revision');
  return {data:revision&&revision[1]!==10?null:{id:repair.id},error:null};
 }}}};
 const gh=async path=>path.endsWith('/7')?done(7):{total_count:1,workflow_runs:[done(9)]};
 const run=new Function('hasDurableMainCIObservation','inFlightRepairTimedOut','gh','stalledRepairDisposition','readStalledRepairRunEvidence','executionGuard','isParisInProcessRunId',compiled+';return requeueTimedOutRepair;')(()=>false,inFlightRepairTimedOut,gh,stalledRepairDisposition,readStalledRepairRunEvidence,executionGuard,isParisInProcessRunId);
 for(const attempt_count of [1,3]){
  writes.length=0;
  assert.equal(await run(db,{...repair,attempt_count}),'deferred');
  assert.ok(writes.some(([key,value])=>key==='ledger_revision'&&value===9));
 }
});
test('missing, negative and fractional revisions defer before evidence reads or writes',async()=>{
 const h=harness(async()=>{throw Error('unexpected evidence read');});
 for(const ledger_revision of [undefined,-1,1.5]){
  assert.equal(await h.run({...repair,ledger_revision}),'deferred');
 }
 assert.equal(h.writes(),0);
});

test('a saved release stays on the canonical release path even if generic GitHub evidence is unavailable',async()=>{
 const h=harness(async()=>{throw Error('generic evidence must not be read');});
 for(const status of ['deploying','verifying']){
  const row={...released,status};
  assert.equal(await h.run(row),false);
  assert.equal(stalledRepairDisposition(row,[done(7),done(9)]).reason,'RELEASE_RECONCILIATION_REQUIRED');
 }
 assert.equal(h.writes(),0);
});
test('no-replay and inconsistent release states cannot enter generic recovery or dispatch',async()=>{
 const h=harness(async()=>{throw Error('generic evidence must not be read');});
 for(const row of [
  {...repair,release_sha:sha},
  {...released,release_sha:'invalid'},
  {...repair,verification:{reconciliation:{replay:false}}},
 ]){
  assert.equal(await h.run(row),'deferred');
  assert.equal(canDispatchParisRepairAttempt(row),false);
 }
 assert.equal(h.writes(),0);
 assert.equal(canDispatchParisRepairAttempt(repair),true);
});
