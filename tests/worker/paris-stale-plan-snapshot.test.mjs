import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
const src=readFileSync(new URL('../../lib/devstudio/studio-run.ts',import.meta.url),'utf8');
const begin=src.indexOf('export async function syncCanonicalStudioRunCheckpoint(');
const project=new Function(stripTypeScriptTypes(src.slice(begin)).replace(/^export /gm,'')+'\nreturn syncCanonicalStudioRunCheckpoint;')();

test('a delayed planner cannot replace the verified run or its receipt',async()=>{
  const record={status:'completed',checkpoint_version:9,result:{task_id:'original',accepted_sha:'verified-fixture'}};
  let directWrites=0;
  const receiptGuard={task_id:'original',status:'running',attempts:1,execution_token:'old-token'};
  const staleRun={id:'run',ownerId:'owner',tenantId:'tenant',stepIds:new Map(),checkpointVersion:8,contentVersion:7,taskReceiptGuard:receiptGuard};
  const db={
    from(){return {update(patch){return {async eq(){directWrites++;Object.assign(record,patch);return {error:null};}};}};},
    async rpc(name,args){
      assert.equal(name,'project_studio_plan_checkpoint_v2');
      assert.equal(args.p_expected_version,8);
      assert.equal(args.p_expected_content_revision,7);
      assert.equal(args.p_run_id,'run');
      assert.equal(args.p_user_id,'owner');
      assert.equal(args.p_tenant_id,'tenant');
      assert.deepEqual(args.p_task_guard,receiptGuard);
      return {data:null,error:null}; // newer persisted revision rejects the stale caller
    },
  };
  await assert.rejects(project(db,staleRun,
    {id:'plan',goal:'test',status:'running',steps:[]}),/STUDIO_CHECKPOINT_STALE/);
  assert.equal(directWrites,0);
  assert.deepEqual([staleRun.checkpointVersion,staleRun.contentVersion],[8,7]);
  assert.deepEqual(record,{status:'completed',checkpoint_version:9,result:{task_id:'original',accepted_sha:'verified-fixture'}});
});
