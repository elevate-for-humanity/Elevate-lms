import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {verifyReviewedPublicationQA,qaProject,migrationName,migrationPath,preflightQuery,coverageQuery} from './verify-reviewed-publication-qa.mjs';
import {stateQuery} from './reviewed-stabilization-migrations.mjs';
const sha='a'.repeat(40);
const env={GITHUB_REPOSITORY:'elevate-for-humanity/Elevate-lms',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_SHA:sha,EXPECTED_MIGRATION_SHA:sha,GH_TOKEN:'github-test',SUPABASE_ACCESS_TOKEN:'supabase-test',MIGRATION_SCOPE:'reviewed-2912',APPLY_REVIEWED_MIGRATIONS:'true',MIGRATION_CONFIRM:'APPLY_PRODUCTION'};
const receipt={version:'20261129180000',name:migrationName};
const goodState={publication_table:true,save_function:true,publication_rls:true,publication_client_access:false,rpc_client_access:false,rpc_security_invoker:true,revision_actor_required:true,draft_generation_function_match:true,publication_cutover_guard:true,publication_functions_match:true};
function fixture(options={}){
 let ledger=options.ledger??[],calls=[],checks=0,sources=0;
 const preflight=()=>({identity:[qaProject],null_actors:0,active_operations:0,original_alias:1,ledger,...options.preflight});
 const request=async(url,init)=>{
  calls.push({url,init});
  assert.equal(url.startsWith(`https://api.supabase.com/v1/projects/${qaProject}/database/`),true);
  assert.equal(init.method,'POST');assert.equal(init.redirect,'error');assert.equal(init.headers.Authorization,'Bearer supabase-test');
  const body=JSON.parse(init.body);
  if(url.endsWith('/migrations')){
   assert.equal(body.name,migrationName);assert.equal(typeof body.query,'string');assert.equal('read_only' in body,false);
   if(options.timeout)throw new DOMException('timeout','TimeoutError');
   ledger=[receipt];return {status:options.applyStatus??200,json:async()=>options.applyBody===undefined?[]:options.applyBody};
  }
  assert.equal(body.read_only,true);
  const result=body.query===preflightQuery?[{qa_preflight:preflight()}]:body.query===stateQuery?[{reviewed_release_state:{...goodState,...options.state}}]:body.query===coverageQuery?[{missing_publication_snapshots:options.coverage??0}]:null;
  assert.ok(result);return {status:options.queryStatus??201,json:async()=>options.queryBody??result};
 };
 return {calls,run:(overrides={})=>verifyReviewedPublicationQA({env,readSource:()=>readFile(migrationPath),getHead:()=>sha,verifyCI:async()=>{checks++;if(options.ciFail)throw Error('CI_FAILED');},verifySource:async()=>{sources++;if(options.sourceFail)throw Error('QA_PUBLICATION_TRUSTED_RELEASE_REQUIRED');},request,...overrides}),checks:()=>checks,sources:()=>sources};
}
test('single native QA migration POST then authoritative ledger/schema readback',async()=>{
 const f=fixture();assert.deepEqual(await f.run(),{status:'verified',project:qaProject,migrationName,applied:true,version:receipt.version});
 assert.equal(f.calls.filter(x=>x.url.endsWith('/migrations')).length,1);assert.equal(f.checks(),2);
 assert.ok(f.calls.every(x=>!x.url.includes('cuxzzpsyufcewtmicszk')));
});
test('existing same-name history never replays; original alias retained and actual schema required',async()=>{
 const f=fixture({ledger:[receipt]});assert.equal((await f.run()).applied,false);
 assert.equal(f.calls.filter(x=>x.url.endsWith('/migrations')).length,0);
 await assert.rejects(fixture({ledger:[receipt],state:{publication_functions_match:false}}).run(),/READBACK_FAILED/);
});
test('local repository/ref/event/head/confirmation/credentials/hash failures precede every API',async()=>{
 for(const patch of [{GITHUB_REPOSITORY:'fork/repo'},{GITHUB_REF:'refs/heads/pr'},{GITHUB_EVENT_NAME:'push'},{GITHUB_SHA:'not-a-sha'},{GITHUB_SHA:''},{EXPECTED_MIGRATION_SHA:'b'.repeat(40)},{GH_TOKEN:''},{SUPABASE_ACCESS_TOKEN:''},{APPLY_REVIEWED_MIGRATIONS:'false'},{MIGRATION_CONFIRM:'yes'},{MIGRATION_SCOPE:'audit-all'},{MIGRATION_SCOPE:undefined}]){
  const f=fixture();await assert.rejects(f.run({env:{...env,...patch}}),/TRUSTED_RELEASE_REQUIRED/);assert.equal(f.calls.length,0);assert.equal(f.checks(),0);assert.equal(f.sources(),0);
 }
 const f=fixture();await assert.rejects(f.run({readSource:async()=>Buffer.from('changed')}),/SOURCE_HASH_MISMATCH/);assert.equal(f.calls.length,0);
});
test('failed exact-main CI prevents any Supabase call',async()=>{const f=fixture({ciFail:true});await assert.rejects(f.run(),/CI_FAILED/);assert.equal(f.calls.length,0);});
test('a pinned release behind the tip verifies when the ancestry proof succeeds (release window, Dec 27 ruling)',async()=>{
 const f=fixture();const result=await f.run({env:{...env,GITHUB_SHA:'c'.repeat(40)}});
 assert.equal(result.status,'verified');assert.equal(result.applied,true);assert.equal(f.sources(),1);
});
test('a checkout that is not main history fails the ancestry proof before CI or any Supabase call',async()=>{
 const f=fixture({sourceFail:true});await assert.rejects(f.run({env:{...env,GITHUB_SHA:'c'.repeat(40)}}),/TRUSTED_RELEASE_REQUIRED/);
 assert.equal(f.calls.length,0);assert.equal(f.checks(),0);assert.equal(f.sources(),1);
});
test('QA identity, null audit actors, pending operations, duplicate or missing original history fail closed',async()=>{
 for(const preflight of [{identity:['cuxzzpsyufcewtmicszk']},{identity:[qaProject,qaProject]},{null_actors:1},{null_actors:null},{null_actors:false},{active_operations:[]},{active_operations:null},{active_operations:1},{original_alias:true},{original_alias:0},{ledger:[receipt,receipt]},{ledger:[{...receipt,version:'bad'}]}]){
  const f=fixture({preflight});await assert.rejects(f.run(),/PREFLIGHT_FAILED/);assert.equal(f.calls.length,1);
 }
});
test('uncertain write timeout makes one attempt, no retry or success readback',async()=>{
 const f=fixture({timeout:true});await assert.rejects(f.run(),/UNCERTAIN_STOP_NO_RETRY/);assert.equal(f.calls.length,2);
});
test('query/apply HTTP and response shapes fail closed',async()=>{
 for(const options of [{queryStatus:200},{queryBody:{}},{applyStatus:201},{applyBody:{unexpected:true}},{applyBody:{}},{applyBody:null},{applyBody:'ok'}])await assert.rejects(fixture(options).run(),/HTTP_|SHAPE_INVALID|APPLY_RESPONSE_INVALID/);
});
test('apply result rows are accepted; the ledger readback stays authoritative',async()=>{
 const f=fixture({applyBody:[{'?column?':1}]});assert.equal((await f.run()).applied,true);
});
test('protected RPC/guard/generation hashes, RLS/ACL, actor requirement and snapshot coverage mandatory',async()=>{
 for(const key of Object.keys(goodState)){
  const f=fixture({ledger:[receipt],state:{[key]:!goodState[key]}});await assert.rejects(f.run(),/READBACK_FAILED/);
 }
 for(const coverage of [1,false,[],{}])await assert.rejects(fixture({ledger:[receipt],coverage}).run(),/READBACK_FAILED/);
});
