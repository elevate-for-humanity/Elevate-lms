import {stripTypeScriptTypes} from 'node:module';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
function compile(path,env,entry){
 const source=readFileSync(path,'utf8').replace(/^import .*$/gm,'').replaceAll('export ','');
 return Function(...Object.keys(env),stripTypeScriptTypes(source)+';return '+entry)(...Object.values(env));
}
const id='12345678-abcd-abcd-abcd-0123456789ab';
for (const phase of ['tick','merge-authorize','merge-result']){
 test(phase+' rejects absent or mismatched identity',async()=>{
  const post=compile('apps/admin/app/api/cron/paris-code-repair/route.ts',{authorizeParisWorkflow:async()=>true,readParisRepairWorker:async()=>['prepare','publish','failure'].includes(phase)?{runId:6,event:'workflow_dispatch'}:null,readParisProtectedMergeWorkflow:async()=>({runId:6}),NextResponse:{json:(_,init)=>init}},'POST');
  const result=await post({headers:{get:()=>null},json:async()=>({phase,repairId:id,runId:7})});
  assert.ok([401,403].includes(result.status));
 });
}
for (const phase of ['dispatch-failure','prepare','publish','failure','repair-status']) {
 test(phase+' refuses even signed calls to the retired workflow',async()=>{
  const post=compile('apps/admin/app/api/cron/paris-code-repair/route.ts',{
   authorizeParisWorkflow:async()=>true, NextResponse:{json:(body,init)=>({...init,body})}
  },'POST');
  const result=await post({headers:{get:()=>null},json:async()=>({phase,repairId:id,runId:7})});
  assert.equal(result.status,410);
  assert.equal(result.body.errorCode,'PARIS_OLD_HANDOFF_RETIRED');
 });
 test(phase+' still rejects unsigned requests before dispatch',async()=>{
  const post=compile('apps/admin/app/api/cron/paris-code-repair/route.ts',{
   authorizeParisWorkflow:async()=>false,authorizeParisDeploymentAppDiagnostic:async()=>false,
   isAuthorizedCronRequest:()=>false,NextResponse:{json:(_,init)=>init}
  },'POST');
  assert.equal((await post({headers:{get:()=>null}})).status,401);
 });
}
for(const [actorId,goal,expected] of [['other','repair',false],['owner','replace',false],['owner','repair',true]]){
 test('manual receipt '+actorId+' '+goal,async()=>{
  const db={from(table){return {select(){return this},eq(){return this},async single(){return {data:{enabled:true,actor_id:'owner'}}},async maybeSingle(){return {data:{id,goal:'repair',status:'patching'}}}}}};
  const submit=compile('lib/devstudio/own-engine/paris-ledger.ts',{requireAdminClient:async()=>db},'submitOwnedRepair');
  const result=submit({actorId,goal,repairId:id});
  if(expected)assert.deepEqual(await result,{id,status:'patching'});
  else await assert.rejects(result,/OWN_ENGINE_APPROVAL_REQUIRED/);
 });
}
