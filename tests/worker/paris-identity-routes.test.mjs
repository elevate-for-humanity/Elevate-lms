import {stripTypeScriptTypes} from 'node:module';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
function compile(path,env,entry){
 const source=readFileSync(path,'utf8').replace(/^import .*$/gm,'').replaceAll('export ','');
 return Function(...Object.keys(env),stripTypeScriptTypes(source)+';return '+entry)(...Object.values(env));
}
const id='12345678-abcd-abcd-abcd-0123456789ab';
const retired=['dispatch-failure','prepare','publish','failure','repair-status'];
const protectedMerge=['merge-authorize','merge-result'];
async function requestPhase(phase,identity=null){
 const post=compile('apps/admin/app/api/cron/paris-code-repair/route.ts',{
  authorizeParisWorkflow:async auth=>auth==='workflow',
  authorizeParisDeploymentAppDiagnostic:async auth=>auth==='diagnostic',
  isAuthorizedCronRequest:req=>req.headers.get('authorization')==='scheduler',
  readParisRepairWorker:async()=>null,
  readParisProtectedMergeWorkflow:async()=>({runId:6}),
  NextResponse:Response,
 },'POST');
 return post({headers:{get:key=>key==='authorization'?identity:null},json:async()=>({phase,repairId:id,runId:7})});
}
for(const phase of ['tick','work',...retired,...protectedMerge]){
 test(phase+' rejects absent and diagnostic-only credentials before routing',async()=>{
  for(const identity of [null,'diagnostic']){
   const result=await requestPhase(phase,identity);
   assert.equal(result.status,401);
   assert.equal((await result.json()).errorCode,'PARIS_WORKFLOW_UNAUTHORIZED');
  }
 });
}
for(const phase of [...retired,...protectedMerge]){
 test(phase+' is outside scheduler authority',async()=>{
  const result=await requestPhase(phase,'scheduler');
  assert.equal(result.status,403);
  assert.equal((await result.json()).errorCode,'PARIS_PLATFORM_PHASE_FORBIDDEN');
 });
}
for(const phase of retired){
 test(phase+' is retired even for an authenticated workflow',async()=>{
  const result=await requestPhase(phase,'workflow');
  assert.equal(result.status,410);
  assert.equal((await result.json()).errorCode,'PARIS_OLD_HANDOFF_RETIRED');
 });
}
test('workflow tick requires a worker identity',async()=>{
 const result=await requestPhase('tick','workflow');
 assert.equal(result.status,403);
 assert.equal((await result.json()).errorCode,'PARIS_WORKFLOW_IDENTITY_REQUIRED');
});
for(const phase of protectedMerge){
 test(phase+' rejects a mismatched workflow run',async()=>{
  assert.equal((await requestPhase(phase,'workflow')).status,401);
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
