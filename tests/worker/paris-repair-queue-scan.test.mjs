import {dispatchOrder, BACKLOG_REQUEUE_RETRY_REASON} from '../../lib/ai/runtime/repair-backlog-disposition.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {courseDefectDisposition} from '../../lib/ai/runtime/code-repair-policy.mjs';
import {claimRepairDispatch} from '../../lib/ai/runtime/single-repair-admission.mjs';

const source=readFileSync(new URL('../../lib/ai/runtime/code-repair.ts',import.meta.url),'utf8');
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;

async function readActualQueue(rows,admission=null){
  const start=source.indexOf(" let queuedQuery=db.from('paris_code_repairs')");
  const end=source.indexOf(' let pending:any=null;',start);
  assert.ok(start>=0&&end>start,'the bounded dispatch queue section must be present');
  const filters=[];let ordering,limit;
  const query={select(){return this;},eq(key,value){filters.push(row=>row[key]===value);return this;},
    in(key,values){filters.push(row=>values.includes(row[key]));return this;},
    order(key,options){ordering={key,...options};return this;},limit(value){limit=value;return this;},
    then(resolve,reject){
      const selected=rows.filter(row=>filters.every(keep=>keep(row))).sort((a,b)=>
        String(a[ordering.key]).localeCompare(String(b[ordering.key]))*(ordering.ascending?1:-1)).slice(0,limit);
      return Promise.resolve({data:selected,error:null}).then(resolve,reject);
    }};
  const db={from(table){assert.equal(table,'paris_code_repairs');return query;}};
  const result=await new AsyncFunction('db','admission','policy',source.slice(start,end)+'\nreturn queued.data;')(db,admission,{actor_id:'owner'});
  return {rows:result,ordering,limit};
}

test('PARIS dispatch scans beyond the first 100 queued repairs without crossing owner or status scope',async()=>{
  const rows=Array.from({length:999},(_,id)=>({id,actor_id:'owner',status:'queued',created_at:String(id).padStart(4,'0')}));
  const result=await readActualQueue([
    {id:'foreign',actor_id:'other-admin',status:'queued',created_at:'0000'},
    {id:'blocked',actor_id:'owner',status:'blocked',created_at:'0000'},...rows,
  ]);
  assert.equal(result.limit,1000);assert.deepEqual(result.ordering,{key:'created_at',ascending:true});
  assert.deepEqual(result.rows,rows);
  await assert.rejects(readActualQueue([...rows,{id:999,actor_id:'owner',status:'queued',created_at:'0999'}]),/PARIS_QUEUED_REPAIR_SCAN_LIMIT/);
  assert.match(source,/for\(const candidate of dispatchOrder\(queued\.data\?\?\[\]\)\)/);
});

test('a scoped admission query selects only its exact queued or blocked repair',async()=>{
  const rows=[
    {id:'selected',actor_id:'owner',status:'blocked',created_at:'0001'},
    {id:'another',actor_id:'owner',status:'queued',created_at:'0000'},
    {id:'terminal',actor_id:'owner',status:'verified',created_at:'0002'},
  ];
  assert.deepEqual((await readActualQueue(rows,{repair_id:'selected'})).rows,[rows[0]]);
  assert.deepEqual((await readActualQueue(rows,{repair_id:'terminal'})).rows,[]);
});

test('PARIS retains transactional revision, attempt and status fencing with source-job eligibility',async()=>{
  assert.match(source,/canDispatchParisRepairAttempt\(candidate\)/);
  assert.match(source,/courseDefectDisposition\(\{source:source\.data,latest:latest\.data,build:build\.data\}\)/);
  const calls=[];
  const db={async rpc(name,args){calls.push({name,args});return {data:null,error:null};}};
  const pending={id:'repair',ledger_revision:17,attempt_count:1,attempt_history:[],source_job_id:null};
  assert.equal(await claimRepairDispatch(db,pending),null,'a lost atomic claim cannot authorize dispatch');
  assert.deepEqual(calls,[{name:'claim_paris_repair_dispatch_v1',args:{p_repair_id:'repair',p_expected_revision:17,
    p_expected_attempt:1,p_admission_id:null,p_monitor_run_id:null,p_monitor_run_attempt:null,p_source_evidence:null}}]);
  await assert.rejects(claimRepairDispatch(db,{...pending,attempt_count:2}),/PARIS_REPAIR_ATTEMPT_BUDGET_EXHAUSTED/);
  assert.equal(calls.length,1,'an exhausted attempt cannot reach the database claim');
  // The real PostgreSQL CI suite executes these transaction/race boundaries.
  // This dependency-free contract also pins where those fences now live.
  const migration=readFileSync(new URL('../../supabase/migrations/20261215190000_paris_single_repair_admission.sql',import.meta.url),'utf8');
  const start=migration.indexOf('create function public.claim_paris_repair_dispatch_v1(');
  const claim=migration.slice(start,migration.indexOf('create function public.bind_paris_repair_dispatch_v1(',start));
  assert.match(claim,/select \* into r from public\.paris_code_repairs where id=p_repair_id for update;/);
  assert.match(claim,/r\.status <> 'queued' and not \(p_admission_id is not null and r\.status='blocked'\)/);
  assert.match(claim,/r\.ledger_revision is distinct from p_expected_revision/);
  assert.match(claim,/r\.attempt_count is distinct from p_expected_attempt/);
  assert.match(claim,/attempt_count=r\.attempt_count\+1/);
});

test('PARIS does not enqueue failed sources belonging to archived or superseded builds',()=>{
  const sweep=source.slice(source.indexOf('const failedPageSize=20;'),source.indexOf('for(const event of eligibleRepairEvents'));
  assert.ok(sweep.includes("from('ultimate_course_builds')"));
  assert.ok(sweep.includes("['running','queued','building','blocked'].includes(build.data.status)"));
  assert.ok(sweep.includes('build.data.profile?.ownerPaused===true'));
  assert.ok(sweep.includes("courseDefectDisposition({source:job,latest:latest.data,build:build.data})!=='repair'"));
  assert.ok(sweep.indexOf('const build=')<sweep.indexOf('await enqueueParisRepair'), 'current-build eligibility must precede enqueue');
});


test('current blocked builds keep failed monitored sources discoverable without reopening superseded or paused work',()=>{
  const source={id:'failed-job',build_id:'current-build',status:'failed',last_error:'ULTIMATE_VIDEO_RENDER_FAILED:PICTURE_CUE_NOT_ALIGNED_TO_SPEECH'};
  const latest={id:'failed-job',build_id:'current-build',status:'failed'};
  const build={id:'current-build',status:'blocked',profile:{ownerPaused:false}};
  assert.equal(courseDefectDisposition({source,latest,build}),'repair');
  assert.equal(courseDefectDisposition({source,latest,build:{...build,status:'archived'}}),'blocked');
  assert.equal(courseDefectDisposition({source,latest,build:{...build,status:'published'}}),'blocked');
  assert.equal(courseDefectDisposition({source,latest,build:{...build,profile:{ownerPaused:true}}}),'blocked');
  const recovery=readFileSync(new URL('../../lib/ai/runtime/code-repair.ts',import.meta.url),'utf8');
  assert.ok(recovery.slice(0,recovery.indexOf('const failedPageSize=20;')).includes("['running','queued','building','blocked'].includes(build.data.status)"));
});

test('the full admission page keeps every row and preserves FIFO within priority groups',()=>{
  const rows=Array.from({length:999},(_,id)=>({id,attempt_history:id%2 ? [] : [{retryReason:BACKLOG_REQUEUE_RETRY_REASON}]}));
  const ordered=dispatchOrder(rows);
  assert.deepEqual(ordered,[...rows.filter(r=>r.id%2),...rows.filter(r=>!(r.id%2))]);
  assert.equal(new Set(ordered).size,999);
});
