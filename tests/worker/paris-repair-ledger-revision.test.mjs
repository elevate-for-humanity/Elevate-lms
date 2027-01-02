import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { PGlite } from '@electric-sql/pglite';
const source=await readFile(new URL('../../lib/ai/runtime/code-repair.ts',import.meta.url),'utf8');
const offset=source.indexOf('function executionGuard(');
const end=source.indexOf('/** Transitions originating',offset);
const compile=new Function('requireAdminClient',stripTypeScriptTypes(source.slice(offset,end))+'\nreturn update;');
test('repair ledger CAS claims one external intent and preserves newer verified evidence',async()=>{
 const db=new PGlite();
 try{
  await db.exec("create role anon;create role authenticated;create role service_role;create table paris_code_repairs(id text primary key,status text,updated_at timestamptz,verification jsonb,release_sha text,error_code text,transition_guard jsonb);insert into paris_code_repairs values ('r','validating',now(),'{}',null,null,null);");
  await db.exec(await readFile(new URL('../../supabase/migrations/20261204115500_version_paris_repair_ledger.sql',import.meta.url),'utf8'));
  const update=compile(async()=>({from(table){
    assert.equal(table,'paris_code_repairs');
    return {update(patch){
      const predicates=[];
      return {eq(key,value){predicates.push([key,value]);return this;},select(){return this;},async maybeSingle(){
        const keys=Object.keys(patch);const vals=[...Object.values(patch),...predicates.map(([,v])=>v)];
        const cols=new Set(['verification','status','updated_at','release_sha','error_code','id','ledger_revision','transition_guard']);
        for(const name of [...keys,...predicates.map(([k])=>k)])assert.ok(cols.has(name));
        const sets=keys.map((k,i)=>`${k}=$${i+1}`).join(',');
        const where=predicates.map(([k],i)=>`${k}=$${i+keys.length+1}`).join(' and ');
        const out=await db.query(`update paris_code_repairs set ${sets} where ${where} returning *`,vals);
        return {data:out.rows[0]??null,error:null};
      }};
    }};
  }}));
  const durable={id:'r',status:'validating',ledger_revision:0};
  const fakeRequests=[];
  const sameVersion=async()=>{
    const copy={...durable};
    await update(copy,{verification:JSON.stringify({protectedMergeRequest:{prNumber:17}})});
    fakeRequests.push(17);
    return copy;
  };
  const results=await Promise.allSettled([sameVersion(),sameVersion()]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.match(String(results.find(x=>x.status==='rejected').reason),/PARIS_REPAIR_SNAPSHOT_STALE/);
  assert.deepEqual(fakeRequests,[17]);
  const current=results.find(x=>x.status==='fulfilled').value;
  await update(current,{status:'verified',release_sha:'immutable-test-fixture',verification:JSON.stringify({exactRuntimeSha:true})});
  await assert.rejects(update({...durable},{status:'blocked',verification:'{}'}),/PARIS_REPAIR_SNAPSHOT_STALE/);
  const after=(await db.query('select * from paris_code_repairs')).rows[0];
  assert.equal(after.status,'verified');assert.equal(after.release_sha,'immutable-test-fixture');
  assert.deepEqual(after.verification,{exactRuntimeSha:true});
 }finally{await db.close();}
});

test('protected merge records intent before dispatch and never blindly retries it',()=>{
 const branch=source.slice(source.indexOf('const alreadyRequested='),source.indexOf('const protectedEvidence='));
 const reserve=branch.indexOf('protectedMergeRequest:requestReceipt');
 const guard=branch.indexOf('if(!alreadyRequested)');
 const post=[...branch.matchAll(/await gh\(['"`]\/actions\/workflows\/paris-protected-merge\.yml\/dispatches['"`]/g)];
 // Exactly two dispatch sites exist, and each is preceded by its own
 // recorded intent receipt: the initial dispatch (guarded by
 // !alreadyRequested) and the recorded-refusal redrive (Jan 2, 2027,
 // bf8bcf5a root fix). A third site, or either site losing its receipt
 // write, breaks this contract.
 assert.equal(post.length,2);
 assert.ok(guard>=0 && reserve>guard && post[0].index>reserve);
 assert.match(branch.slice(post[0].index),/method:'POST'/);
 assert.doesNotMatch(branch,/staleRequest/);
 // The redrive may fire only on a recorded refusal for this exact PR and
 // head, is bounded at three dispatches per head, clears the refusal, and
 // records a fresh intent receipt (rotated nonce) before its POST.
 const receipts=[...branch.matchAll(/protectedMergeRequest:requestReceipt/g)];
 assert.equal(receipts.length,2);
 assert.ok(receipts[1].index>post[0].index && receipts[1].index<post[1].index);
 const redrive=branch.slice(branch.indexOf('Recorded-refusal redrive'),post[1].index);
 assert.match(redrive,/refusal\?\.merged===false/);
 assert.match(redrive,/refusal\?\.prNumber===pr\.number/);
 assert.match(redrive,/dispatchCount<3/);
 assert.match(redrive,/protectedMergeResult:null/);
 assert.match(redrive,/protectedMergeDispatchCount:dispatchCount\+1/);
 assert.match(branch.slice(post[1].index),/method:'POST'/);
});

test('late merge callback preserves the exact verified ledger and rejects different intents',async()=>{
 const db=new PGlite();
 try {
   const repair='00000000-0000-0000-0000-000000000001';
   const head='1'.repeat(40),merge='2'.repeat(40);
   await db.exec('create role anon;create role authenticated;create role service_role;create table paris_code_repairs(id uuid primary key,status text,verification jsonb,release_sha text);');
   await db.exec(await readFile(new URL('../../supabase/migrations/20261204115500_version_paris_repair_ledger.sql',import.meta.url),'utf8'));
   const summary={protectedMergeRequest:{prNumber:17,headSha:head},pullRequest:{number:17,headSha:head},runtimeEvidence:{verified:true},deployment:{id:42}};
   await db.query("insert into paris_code_repairs(id,status,verification,release_sha) values ($1,'verified',$2,$3)",[repair,JSON.stringify(summary),merge]);
   const record=async(pr,sha,run,receipt)=>(await db.query(
     'select public.record_exact_paris_merge_receipt_v1($1,$2,$3,$4,$5) as accepted',[repair,pr,sha,run,JSON.stringify(receipt)])).rows[0].accepted;
   assert.equal(await record(18,head,4,{merged:true,mergeCommitSha:merge}),false);
   assert.equal(await record(17,head,4,{merged:true,mergeCommitSha:'3'.repeat(40)}),false);
   assert.equal(await record(17,head,4,{merged:true,mergeCommitSha:merge,at:'first'}),true);
   assert.equal(await record(17,head,4,{merged:true,mergeCommitSha:merge,at:'duplicate'}),true);
   assert.equal(await record(17,head,4,{merged:false,reason:'late failure'}),false);
   assert.equal(await record(17,head,5,{merged:true,mergeCommitSha:merge}),false);
   const current=(await db.query('select * from paris_code_repairs')).rows[0];
   assert.equal(current.ledger_revision,1);
   assert.equal(current.status,'verified');assert.equal(current.release_sha,merge);
   assert.deepEqual(current.verification.runtimeEvidence,{verified:true});
   assert.deepEqual(current.verification.deployment,{id:42});
   assert.equal(current.verification.protectedMergeResult.at,'first');
 }finally{await db.close();}
});

test('PARIS observes exact-target receipts for all destinations and cannot send any deployment',()=>{
 const branch=source.slice(source.indexOf('const ownership=await resolveParisReleaseOwner({sha:targetSha'),source.indexOf('let courseDeploymentEvidence'));
 assert.match(branch,/inspectNativeWebJobs\(/);
 assert.match(branch,/parentRunId:controller.id/);
 assert.match(branch,/if\(missing\)/);
 assert.doesNotMatch(branch,/dispatches|method:\s*'POST'|nextRepairDeployment/);
});


test('additive merge receipt v2 needs quiescence, signed-owner-shaped intent and the live ledger revision', async()=>{
 const db=new PGlite(), id='11111111-1111-1111-1111-111111111111',
  nonce='22222222-2222-2222-2222-222222222222', head='a'.repeat(40), merged='b'.repeat(40);
 const first=await readFile(new URL('../../supabase/migrations/20261204115500_version_paris_repair_ledger.sql',import.meta.url),'utf8');
 const migration=await readFile(new URL('../../supabase/migrations/20261204120500_fence_paris_merge_receipt_owner.sql',import.meta.url),'utf8');
 const claim=async(v,run=25,attempt=1,reservation=nonce)=>(await db.query(
  'select public.claim_exact_paris_merge_owner_v2($1,$2,17,$3,$4,$5,$6)::text r',[id,v,head,run,attempt,reservation])).rows[0].r;
 const record=async(v,run=25,attempt=1,receipt={merged:true,mergeCommitSha:merged})=>(await db.query(
  'select public.record_exact_paris_merge_receipt_v2($1,$2,17,$3,$4,$5,$6,$7)::text r',
  [id,v,head,run,attempt,nonce,JSON.stringify(receipt)])).rows[0].r;
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role;
   create table public.paris_autopilot_policy(id boolean primary key,enabled boolean not null);
   create table public.paris_code_repairs(id uuid primary key,status text,verification jsonb,release_sha text);
   insert into public.paris_autopilot_policy values(true,true);`);
  await db.exec(first);
  await assert.rejects(db.exec(migration),/PARIS_MERGE_V2_QUIESCENCE_REQUIRED/);
  await db.exec('update public.paris_autopilot_policy set enabled=false');
  await db.query("insert into public.paris_code_repairs values($1,'validating',$2,null)",
   [id,JSON.stringify({protectedMergeRequest:{prNumber:17,headSha:head}})]);
  await assert.rejects(db.exec(migration),/PARIS_MERGE_V2_QUIESCENCE_REQUIRED/);
  assert.equal((await db.query("select to_regprocedure('public.claim_exact_paris_merge_owner_v2(uuid,bigint,bigint,text,bigint,integer,text)') is null absent")).rows[0].absent,true);
  await db.exec("update public.paris_code_repairs set status='blocked'");
  await db.exec(migration);
  // Retired v1 is inert even when supplied a previously matching request.
  assert.equal((await db.query("select public.record_exact_paris_merge_receipt_v1($1,17,$2,25,'{\"merged\":false}') as recorded",[id,head])).rows[0].recorded,false);
  const fixture=withNonce=>JSON.stringify({pullRequest:{number:17,headSha:head},protectedMergeRequest:{prNumber:17,headSha:head,...(withNonce?{nonce}:{})}});
  await db.query("update public.paris_code_repairs set status='validating',verification=$2 where id=$1",[id,fixture(false)]);
  assert.equal(await claim(2),null);
  await db.query('update public.paris_code_repairs set verification=$2 where id=$1',[id,fixture(true)]);
  assert.equal(await claim(2),null);
  assert.equal(await record(3),null);
  assert.equal(await claim(3), '4');
  assert.equal(await claim(4), '4');
  assert.equal(await claim(4,26),null);
  assert.equal(await claim(4,25,2),null);
  assert.equal(await record(4,26),null);
  assert.equal(await record(4,25,2),null);
  assert.equal(await record(4), '5');
  assert.equal(await record(4),null);
  assert.equal(await record(5), '5');
  assert.equal(await record(5,25,1,{merged:true,mergeCommitSha:'c'.repeat(40)}),null);
  assert.equal(await record(5,25,1,{merged:true,mergeCommitSha:merged,ciIntent:true}),'6');
  assert.equal(await record(6,25,1,{merged:true,mergeCommitSha:merged,ciIntent:true}),null);
  await db.query("update public.paris_code_repairs set status='deploying' where id=$1",[id]);
  assert.equal(await record(7),null);
  const final=(await db.query('select status,verification,ledger_revision::text from public.paris_code_repairs where id=$1',[id])).rows[0];
  assert.equal(final.status,'deploying');
  assert.equal(final.ledger_revision,'7');
  assert.equal(final.verification.protectedMergeCiDisposition.sha,merged);
  assert.equal(final.verification.protectedMergeResult.mergeCommitSha,merged);
 }finally{await db.close();}
});

test('prepare failure retries a revision conflict and preserves the concurrent PostgreSQL receipt', async () => {
 const {recordOwnedParisPrepareFailure} = await import('../../lib/ai/runtime/paris-owned-transition.mjs');
 const db = new PGlite();
 try {
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table paris_code_repairs(id text primary key,workflow_run_id int,status text,updated_at timestamptz,
      verification jsonb,release_sha text,error_code text);
    insert into paris_code_repairs values ('r',7,'patching',now(),'{}',null,null);`);
  await db.exec(await readFile(new URL('../../supabase/migrations/20261204115500_version_paris_repair_ledger.sql',import.meta.url),'utf8'));
  let writes=0;
  const client={from(table){
   assert.equal(table,'paris_code_repairs');
   const filters={}; let patch;
   return {select(){return this;},eq(k,v){filters[k]=v;return this;},update(v){patch=v;return this;},
    async maybeSingle(){
     const {id,workflow_run_id:run,status,ledger_revision:revision}=filters;
     if(!patch){
      const result=await db.query('select * from paris_code_repairs where id=$1 and workflow_run_id=$2 and status=$3',[id,run,status]);
      return {data:result.rows[0]??null};
     }
     if(++writes===1)await db.exec(`update paris_code_repairs set verification='{"concurrent":true}' where id='r'`);
     const result=await db.query(`update paris_code_repairs set status=$5,verification=$6,error_code=$7,updated_at=$8
      where id=$1 and workflow_run_id=$2 and status=$3 and ledger_revision=$4 returning id,ledger_revision`,
      [id,run,status,revision,patch.status,JSON.stringify(patch.verification),patch.error_code,patch.updated_at]);
     return {data:result.rows[0]??null};
    }};
  }};
  const args={id:'r',runId:7,revision:0,errorCode:'PARIS_PATCH_FAILED: PARIS_REPAIR_TIMEOUT',rawMessage:'The operation was aborted.'};
  // The concurrent write fences this stale caller out: it stops without
  // overwriting the newer PostgreSQL receipt.
  assert.equal(await recordOwnedParisPrepareFailure(client,args),false);
  assert.equal(writes,1);
  const {rows:[raced]}=await db.query("select * from paris_code_repairs where id='r'");
  assert.equal(raced.status,'patching');
  assert.equal(raced.ledger_revision,1);
  assert.equal(raced.verification.concurrent,true);
  // A caller fenced at the current revision records the failure and still
  // preserves the concurrent receipt.
  assert.equal(await recordOwnedParisPrepareFailure(client,{...args,revision:1}),true);
  assert.equal(writes,2);
  const {rows:[row]}=await db.query("select * from paris_code_repairs where id='r'");
  assert.equal(row.status,'blocked');
  assert.equal(row.ledger_revision,2);
  assert.equal(row.verification.concurrent,true);
  assert.equal(row.verification.prepareErrorDetail.message,args.rawMessage);
  assert.equal(await recordOwnedParisPrepareFailure(client,{...args,revision:1}),false);
 } finally {await db.close();}
});
