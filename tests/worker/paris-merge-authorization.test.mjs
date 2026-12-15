import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateKeyPairSync, sign, verify } from 'node:crypto';
import { stripTypeScriptTypes } from 'node:module';
import { infrastructureMergeEvidence } from '../../lib/devstudio/infrastructure-repair.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const source = read('../../lib/ai/runtime/code-repair.ts');
const policy = read('../../lib/ai/runtime/code-repair-policy.mjs');
const route = read('../../apps/admin/app/api/cron/paris-code-repair/route.ts');
const identitySource = read('../../lib/paris-workflow-identity.ts');
const sql = read('../../supabase/migrations/20261204120500_fence_paris_merge_receipt_owner.sql');
const driver = read('../../scripts/paris-protected-merge.mjs');
const repository='elevate-for-humanity/Elevate-lms', workflow='.github/workflows/paris-protected-merge.yml';
const workflowRef=repository+'/'+workflow+'@refs/heads/main', head='a'.repeat(40), mergedSha='b'.repeat(40);
const id='00000000-0000-4000-8000-000000000042', nonce='aabbccdd-1111-4222-8333-123456789abc';
const identity={runId:123,runAttempt:2};
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const issued={iss:'https://token.actions.githubusercontent.com',aud:'elevate-paris-code-repair',
 repository,ref:'refs/heads/main',workflow_ref:workflowRef,event_name:'workflow_dispatch',run_id:'123',run_attempt:'2'};
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
const signed=(patch={})=>{
 const unsigned=encode({alg:'RS256'})+'.'+encode({...issued,...patch});
 return unsigned+'.'+sign('RSA-SHA256',Buffer.from(unsigned),privateKey).toString('base64url');
};
const compile=(text,...args)=>new Function(...args,stripTypeScriptTypes(
 'function fixture(){\n'+text.replace(/^import .*\n/gm,'').replace(/^export /gm,'')+'\n}',
)+'\nreturn fixture();');
const identityFunctions=compile(identitySource+'\nreturn {readParisProtectedMergeWorkflow,authorizeParisWorkflow};',
 'createRemoteJWKSet','jwtVerify')(
 url=>{assert.equal(url.href,issued.iss+'/.well-known/jwks');return 'fixture-jwks';},
 async(token,key,options)=>{
  assert.equal(key,'fixture-jwks');
  assert.deepEqual(options,{issuer:issued.iss,audience:issued.aud,algorithms:['RS256'],clockTolerance:5});
  const [header,body,signature]=token.split('.');
  if(!signature||!verify('RSA-SHA256',Buffer.from(header+'.'+body),publicKey,Buffer.from(signature,'base64url')))
   throw Error('fixture signature invalid');
  const payload=JSON.parse(Buffer.from(body,'base64url').toString('utf8'));
  if(payload.iss!==options.issuer||payload.aud!==options.audience)throw Error('fixture issuer or audience invalid');
  return {payload};
 },
);
const title=compile(policy+'\nreturn protectedMergeObservationTitle;')();

function callbackFixture({row,runPatch={},receiptRevision=9,claimRevision=8,prSha=mergedSha,prPatch={}}={}){
 const authenticated={id:123,run_attempt:2,path:workflow,event:'workflow_dispatch',head_branch:'main',
  head_repository:{full_name:repository},display_title:title(id,42,head,nonce),status:'in_progress',...runPatch};
 const calls=[];
 const db={
  from(table){assert.equal(table,'paris_code_repairs');return {
   select(columns){assert.match(columns,/ledger_revision/);return this;},
   eq(field,value){assert.deepEqual([field,value],['id',id]);return this;},
   async single(){return {data:row??{status:'validating',ledger_revision:7,verification:{pullRequest:{number:42,headSha:head}}}};},
  };},
  async rpc(name,params){
   calls.push({name,params});return {data:name==='claim_exact_paris_merge_owner_v2'?claimRevision:receiptRevision};
  },
 };
 const gh=async path=>{
  calls.push(path);
  if(path==='/actions/runs/123')return authenticated;
  assert.equal(path,'/pulls/42');return {base:{ref:'main'},head:{sha:head},state:'closed',merged:true,merge_commit_sha:prSha,...prPatch};
 };
 const start=source.indexOf('type MergeWorkflowIdentity='),end=source.indexOf('export async function publishParisRepair',start);
 const methods=compile(source.slice(start,end)+'\nreturn {authorizeParisProtectedMerge,recordParisMergeResult};',
  'gh','REPAIR_REPOSITORY','requireAdminClient','protectedMergeObservationTitle','infrastructureMergeEvidence','assertParisRepairSideEffectAuthority'
 )(gh,repository,async()=>db,title,infrastructureMergeEvidence,async(_db,repairId)=>assert.equal(repairId,id));
 return {calls,...methods};
}

test('real claim handling accepts only signed protected merge run and attempt',async()=>{
 const {readParisProtectedMergeWorkflow,authorizeParisWorkflow}=identityFunctions;
 assert.deepEqual(await readParisProtectedMergeWorkflow('Bearer '+signed()),identity);
 for(const patch of [{run_attempt:'0'},{run_attempt:undefined},{run_id:'123\n'},{run_id:'0'},{event_name:'push'},
  {ref:'refs/heads/not-main'},{repository:'another/repo'},{aud:'other-audience'},
  {workflow_ref:workflowRef.replace('paris-protected-merge','paris-code-repair')},
  {job_workflow_ref:workflowRef.replace('paris-protected-merge','paris-code-repair')}])
  assert.equal(await readParisProtectedMergeWorkflow('Bearer '+signed(patch)),null);
 assert.equal(await authorizeParisWorkflow('Bearer '+signed({
  workflow_ref:workflowRef.replace('paris-protected-merge','paris-code-repair'),
 })),true,'general repair authority is separate from merge authority');
 const proof=signed().split('.');proof[2]=Buffer.alloc(256,0).toString('base64url');
 assert.equal(await readParisProtectedMergeWorkflow('Bearer '+proof.join('.')),null);
});

test('merge authorization binds verified PR, head, run/attempt, nonce and current ledger revision',async()=>{
 const f=callbackFixture();
 assert.deepEqual(await f.authorizeParisProtectedMerge(id,42,head,identity,nonce,false),
  {authorized:true,reasons:[],ledgerRevision:8});
 assert.deepEqual(f.calls,['/actions/runs/123',{name:'claim_exact_paris_merge_owner_v2',params:{
  p_id:id,p_revision:7,p_pr:42,p_head:head,p_run:123,p_attempt:2,p_nonce:nonce}}]);
 for(const [pr,sha,reservation] of [[43,head,nonce],[42,mergedSha,nonce],[42,head,'']]){
  const next=callbackFixture();
  assert.equal((await next.authorizeParisProtectedMerge(id,pr,sha,identity,reservation,false)).authorized,false);
  assert.deepEqual(next.calls,[]);
 }
 const finalized=callbackFixture({row:{status:'deploying',ledger_revision:8,verification:{pullRequest:{number:42,headSha:head}}}});
 assert.equal((await finalized.authorizeParisProtectedMerge(id,42,head,identity,nonce,false)).authorized,false);
 assert.deepEqual(finalized.calls,[]);
 const checkOnly=callbackFixture();
 assert.equal((await checkOnly.authorizeParisProtectedMerge(id,42,head,identity,'',true)).authorized,true);
 assert.deepEqual(checkOnly.calls,[]);
 const stale=callbackFixture({runPatch:{run_attempt:1}});
 await assert.rejects(stale.authorizeParisProtectedMerge(id,42,head,identity,nonce,false),/WORKFLOW_MISMATCH/);
 assert.deepEqual(stale.calls,['/actions/runs/123']);
 const lostOwner=callbackFixture({claimRevision:null});
 assert.equal((await lostOwner.authorizeParisProtectedMerge(id,42,head,identity,nonce,false)).authorized,false);
});

test('route supplies signed run attempt and bounded inputs to the v2 recorder, never body identity',async()=>{
 const calls=[];
 const POST=compile(route+'\nreturn POST;',
  'authorizeParisWorkflow','authorizeParisDeploymentAppDiagnostic','readParisProtectedMergeWorkflow',
  'NextResponse','withWorkflowGitHubToken','recordParisMergeResult'
 )(identityFunctions.authorizeParisWorkflow,async()=>false,identityFunctions.readParisProtectedMergeWorkflow,
  Response,async(token,work)=>{assert.equal(token,'fixture-gh-token');return work();},
  async(...args)=>{calls.push(args);return {recorded:true,ledgerRevision:9};});
 const request=(patch={},jwt=signed())=>POST(new Request('https://admin.example.test/api/cron/paris-code-repair',{
  method:'POST',headers:{authorization:'Bearer '+jwt,'x-paris-github-token':'fixture-gh-token'},
  body:JSON.stringify({phase:'merge-result',repairId:id,runId:123,prNumber:42,expectedHeadSha:head,
   nonce,ledgerRevision:8,merged:true,mergeCommitSha:mergedSha,reasons:Array.from({length:12},(_,i)=>i),
   runAttempt:99, ...patch}),
 }));
 assert.equal((await request({runId:456})).status,401);
 assert.equal((await request({ledgerRevision:-1})).status,400);
 assert.equal((await request({nonce:42})).status,400);
 assert.equal((await request({},signed({workflow_ref:workflowRef.replace('paris-protected-merge','paris-code-repair')}))).status,401);
 assert.deepEqual(calls,[]);
 const accepted=await request({ciIntent:true});
 assert.equal(accepted.status,200);
 assert.deepEqual(calls[0],[id,{merged:true,prNumber:42,expectedHeadSha:head,ciIntent:true,
  mergeCommitSha:mergedSha,reason:null,reasons:['0','1','2','3','4','5','6','7'],identity,nonce,ledgerRevision:8}]);
});

test('v2 receipt checks exact provider merge and propagates atomic owner rejection',async()=>{
 const candidate={merged:true,mergeCommitSha:mergedSha,identity,prNumber:42,expectedHeadSha:head,nonce,ledgerRevision:8};
 const good=callbackFixture();
 assert.deepEqual(await good.recordParisMergeResult(id,candidate),{recorded:true,ledgerRevision:9});
 assert.deepEqual(good.calls,['/actions/runs/123','/pulls/42',{name:'record_exact_paris_merge_receipt_v2',params:{
  p_id:id,p_revision:8,p_pr:42,p_head:head,p_run:123,p_attempt:2,p_nonce:nonce,
  p_receipt:{merged:true,mergeCommitSha:mergedSha,reason:null,reasons:null,ciIntent:false},
 }}]);
 const changed=callbackFixture({prSha:head});
 await assert.rejects(changed.recordParisMergeResult(id,candidate),/EVIDENCE_MISMATCH/);
 assert.deepEqual(changed.calls,['/actions/runs/123','/pulls/42']);
 for (const prPatch of [{base:{ref:'release'}},{merged:false},{merge_commit_sha:undefined}]) {
  const malformed=callbackFixture({prPatch});
  await assert.rejects(malformed.recordParisMergeResult(id,candidate),/REPAIR_PULL_REQUEST_CHANGED|REPAIR_PULL_REQUEST_CLOSED|EVIDENCE_MISMATCH/);
  assert.deepEqual(malformed.calls,['/actions/runs/123','/pulls/42']);
 }
 const rejected=callbackFixture({receiptRevision:null});
 await assert.rejects(rejected.recordParisMergeResult(id,{...candidate,ciIntent:true}),/INTENT_MISMATCH/);
 assert.equal(rejected.calls.at(-1).params.p_receipt.ciIntent,true);
 assert.match(sql,/where id=p_id for update/);
 assert.match(sql,/r\.status is distinct from 'validating'/);
 assert.match(sql,/r\.ledger_revision is distinct from p_revision/);
 assert.match(sql,/protectedMergeOwner' is distinct from/);
 assert.match(sql,/protectedMergeRequest,nonce/);
 assert.match(sql,/jsonb_set\(r\.verification,'\{protectedMergeResult\}'/);
 assert.match(sql,/record_exact_paris_merge_receipt_v1[\s\S]*?select false/);
});

test('driver authorizes before approval and reauthorizes before merge, then records receipt and separate CI intent',()=>{
 const authorizeAt=driver.indexOf('await authorizeMerge(checkOnly)');
 const approveAt=driver.indexOf("event: 'APPROVE'");
 const finalAuthorization=driver.indexOf('await authorizeMerge(false)');
 const mergeAt=driver.indexOf('/merge`');
 const receiptAt=driver.indexOf("await report('merge-result', { merged: true, runId: RUN_ID, mergeCommitSha: result.sha });");
 const ciIntent=driver.indexOf('ciIntent: true');
 const ciPost=driver.indexOf('/ci.yml/dispatches`');
 assert.ok(authorizeAt>0&&authorizeAt<approveAt&&approveAt<finalAuthorization&&finalAuthorization<mergeAt);
 assert.ok(mergeAt<receiptAt&&receiptAt<ciIntent&&ciIntent<ciPost);
 const reports=driver.match(/report\('(merge-authorize|merge-result)'[^\n]*/g)??[];
 assert.ok(reports.length>=6);
 for(const call of reports)assert.match(call,/runId:/);
});
