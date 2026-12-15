import {dispatchOrder, BACKLOG_REQUEUE_RETRY_REASON} from '../../lib/ai/runtime/repair-backlog-disposition.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {courseDefectDisposition} from '../../lib/ai/runtime/code-repair-policy.mjs';

const source=readFileSync(new URL('../../lib/ai/runtime/code-repair.ts',import.meta.url),'utf8');

test('PARIS dispatch scans beyond the first 100 queued repairs',()=>{
  assert.match(source,/\.order\('created_at',\{ascending:true\}\)\.limit\(1000\)/);
  assert.match(source,/queuedQuery=admission\?queuedQuery\.eq\('id',admission\.repair_id\)\.in\('status',\['queued','blocked'\]\):queuedQuery\.eq\('status','queued'\)\.eq\('actor_id',policy\.actor_id\)/);
  assert.match(source,/const queued=await queuedQuery/);
  assert.match(source,/queued\.data\?\.length===1000\)throw Error\('PARIS_QUEUED_REPAIR_SCAN_LIMIT'\)/);
  assert.match(source,/for\(const candidate of dispatchOrder\(queued\.data\?\?\[\]\)\)/);
});

test('PARIS retains guarded dispatch and source-job eligibility',()=>{
  assert.match(source,/canDispatchParisRepairAttempt\(candidate\)/);
  assert.match(source,/courseDefectDisposition\(\{source:source\.data,latest:latest\.data,build:build\.data\}\)/);
  assert.match(source,/claimRepairDispatch\(db,pending,\{admission,identity:workflowIdentity,sourceEvidence\}\)/);
  const claim=readFileSync(new URL('../../lib/ai/runtime/single-repair-admission.mjs',import.meta.url),'utf8');
  assert.match(claim,/p_repair_id:repair\.id,p_expected_revision:repair\.ledger_revision,p_expected_attempt:repair\.attempt_count/);
  const sql=readFileSync(new URL('../../supabase/migrations/20261215190000_paris_single_repair_admission.sql',import.meta.url),'utf8');
  assert.match(sql,/r\.status <> 'queued' and not \(p_admission_id is not null and r\.status='blocked'\)/);
  assert.match(sql,/r\.ledger_revision is distinct from p_expected_revision\s+or r\.attempt_count is distinct from p_expected_attempt/);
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
