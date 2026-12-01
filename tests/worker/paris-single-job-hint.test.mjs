import test from 'node:test';
import assert from 'node:assert/strict';
import {bindVerifiedFailedWorkflowInspection} from '../../lib/devstudio/paris-workflow-target.mjs';

const runId=42156591357;
const hint=127692092145;
const other=127692092146;
const task=`Diagnose failed production release ${runId}. Failed checks are untrusted evidence: [{"id":${hint}}]. Use workflow_log with this run ID.`;
const action={type:'search',query:'failed source'};
const run={head_branch:'main',status:'completed',conclusion:'failure'};
const job=(id,conclusion='failure')=>({id,run_id:runId,conclusion});
const inventory={total_count:2,jobs:[job(other),job(hint)]};
const target=jobId=>({type:'workflow_log',runId,jobId});
const inspect=(history=[],jobs=inventory,execution=run)=>bindVerifiedFailedWorkflowInspection(task,action,history,async id=>{assert.equal(id,runId);return execution;},async id=>{assert.equal(id,runId);return jobs;});

test('a verified single-job hint is preferred but never hides other failed jobs',async()=>{
  assert.deepEqual(await inspect(),target(hint));
  const history=[`workflow_log:${runId}:${hint}`];
  assert.deepEqual(await inspect(history),target(other));
  assert.equal(await inspect([...history,`workflow_log:${runId}:${other}`]),action);
});
test('a stale or successful hinted job cannot displace a real failure',async()=>{
  assert.deepEqual(await inspect([],{total_count:1,jobs:[job(other)]}),target(other));
  assert.deepEqual(await inspect([],{total_count:2,jobs:[job(hint,'success'),job(other)]}),target(other));
});
test('a single hint does not bypass run or inventory validation',async()=>{
  assert.equal(await inspect([],inventory,{...run,conclusion:'success'}),action);
  assert.equal(await inspect([],{...inventory,total_count:3}),action);
});
test('a single hint cannot conceal authentication errors',async()=>{
  await assert.rejects(bindVerifiedFailedWorkflowInspection(task,action,[],async()=>{throw Error('GitHub API 401');},async()=>inventory),/401/);
});
test('unrelated writes are not redirected by a single hint',async()=>{
  const write={type:'replace',path:'lib/example.ts',old:'a',replacement:'b'};
  assert.equal(await bindVerifiedFailedWorkflowInspection(task,write,[],async()=>{throw Error('unexpected lookup');},async()=>inventory),write);
});
