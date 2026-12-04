import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { PGlite } from '@electric-sql/pglite';
const source=await readFile(new URL('../../lib/ai/runtime/code-repair.ts',import.meta.url),'utf8');
const offset=source.indexOf('async function update(');
const end=source.indexOf('/** Transitions originating',offset);
const compile=new Function('requireAdminClient',stripTypeScriptTypes(source.slice(offset,end))+'\nreturn update;');
test('repair ledger CAS claims one external intent and preserves newer verified evidence',async()=>{
 const db=new PGlite();
 try{
  await db.exec("create role anon;create role authenticated;create role service_role;create table paris_code_repairs(id text primary key,status text,updated_at timestamptz,verification jsonb,release_sha text,error_code text);insert into paris_code_repairs values ('r','validating',now(),'{}',null,null);");
  await db.exec(await readFile(new URL('../../supabase/migrations/20261204115500_version_paris_repair_ledger.sql',import.meta.url),'utf8'));
  const update=compile(async()=>({from(table){
    assert.equal(table,'paris_code_repairs');
    return {update(patch){
      const predicates=[];
      return {eq(key,value){predicates.push([key,value]);return this;},select(){return this;},async maybeSingle(){
        const keys=Object.keys(patch);const vals=[...Object.values(patch),...predicates.map(([,v])=>v)];
        const cols=new Set(['verification','status','updated_at','release_sha','error_code','id','ledger_revision']);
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
 const intent=branch.indexOf('await update(repair');
 const external=branch.indexOf("await gh(`/actions/workflows/paris-protected-merge.yml/dispatches`");
 assert.ok(intent>=0 && external>intent);
 assert.doesNotMatch(branch,/staleRequest/);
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
