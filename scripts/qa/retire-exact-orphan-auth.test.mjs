import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { retireExactOrphans, requireAdmission, runProtected, scopeName, confirmation, snapshotSQL, referencesSQL, referenceCatalogSQL } from './retire-exact-orphan-auth.mjs';

const ids=Array.from({length:5},(_,i)=>'00000000-0000-0000-0000-00000000020'+i);
const digest=(value,algorithm='sha256')=>createHash(algorithm).update(value).digest('hex');
const scope={identityDigests:ids.map(id=>digest(id)),fingerprint:digest(ids.slice().sort().join(','),'md5'),binderDigest:'fictional-binder',employerDigest:'fictional-employer'};
const linkRows=[{key:'public.digital_binders.user_id',n:1},{key:'public.employers.owner_user_id',n:1}];
const catalog=[
 {schema_name:'public',table_name:'digital_binders',column_name:'user_id',uuid_type:true,exact_identity:true},
 {schema_name:'public',table_name:'employers',column_name:'owner_user_id',uuid_type:true,exact_identity:true},
 ...Array.from({length:685},(_,i)=>({schema_name:'fixture',table_name:'record_'+i,column_name:'id',uuid_type:true,exact_identity:true})),
];
function fixture({already=[],snapshotPatch={},links=linkRows,failAt='',transportLost=false,hardDelete=false,leaveSessions=false,mainMoves=false}={}) {
 const rows=ids.map(id=>({id,retired:already.includes(id),eligible:!already.includes(id),profiles:0,sessions:already.includes(id)?0:1,unrevoked_refresh_tokens:already.includes(id)?0:1}));
 const deletes=[],queries=[],receipts=[];let mainChecks=0;
 const snapshot=()=>({ban_ready:true,targets:structuredClone(rows),active_orphans:rows.filter(r=>!r.retired).length,unapproved_orphans:0,
  binders:1,employers:1,binder_digest:scope.binderDigest,employer_digest:scope.employerDigest,program_links:0,storage_ownership:0,...snapshotPatch});
 const read=async q=>{
  queries.push(q);
  assert.match(q,/^with target_users as|^select distinct/);
  assert.doesNotMatch(q,/\b(?:delete from|update auth\.|insert into|alter table|drop table|truncate)\b/i);
  if(q===referenceCatalogSQL)return catalog;
  if(q.includes("'ban_ready'"))return [{snapshot:snapshot()}];
  if(q.startsWith('with target_users as')&&q.includes('refs where n>0'))return links;
  throw Error('unexpected synthetic query');
 };
 const admin={
  async getUserById(id){
   receipts.push(id);
   if(id===failAt)return {error:{status:500},data:null};
   const row=rows.find(r=>r.id===id);
   if(!row||row.retired)return {data:null,error:{status:404,code:'user_not_found'}};
   return {data:{user:{id,email:'fixture@qa.invalid',email_confirmed_at:'2026-12-01',role:'authenticated',aud:'authenticated'}},error:null};
  },
  async deleteUser(id,soft){
   deletes.push([id,soft]);assert.equal(soft,true);assert.ok(ids.includes(id));
   const i=rows.findIndex(row=>row.id===id);assert.ok(i>=0);
   if(hardDelete)rows.splice(i,1);
   else Object.assign(rows[i],{retired:true,eligible:false,sessions:leaveSessions?1:0,unrevoked_refresh_tokens:leaveSessions?1:0});
   if(transportLost)throw Error('lost response');
   return {data:{},error:null};
  }
 };
 const verifyMain=async()=>{mainChecks++;if(mainMoves&&mainChecks>1)throw Error('QA_AUTH_MAIN_CHANGED');};
 return {rows,deletes,queries,receipts,run:(apply=false)=>retireExactOrphans({read,admin,scope,apply,verifyMain})};
}

test('dry-run proves exact five candidates and historical rows; no SDK mutation',async()=>{
 const f=fixture();const result=await f.run();
 assert.deepEqual(result,{mode:'dry-run',approved:5,pending:5,alreadyRetired:0,linkedRecordsPreserved:true});
 assert.equal(f.deletes.length,0);assert.equal(f.receipts.length,5);
});
test('applies only the exact five via official soft-delete and confirms DB tombstones plus sessions and links',async()=>{
 const f=fixture();const result=await f.run(true);
 assert.deepEqual(f.deletes,ids.map(id=>[id,true]));
 assert.equal(result.retired,5);assert.equal(result.activeOrphans,0);assert.equal(result.linkedRecordsPreserved,true);
 assert.ok(f.rows.every(row=>row.retired&&row.sessions===0&&row.unrevoked_refresh_tokens===0));
 assert.equal(f.queries.filter(q=>q===referenceCatalogSQL).length,2);
});
test('partial interrupted execution resumes only remaining exact identities; already retired are never deleted again',async()=>{
 const f=fixture({already:ids.slice(0,2)});
 assert.equal((await f.run()).pending,3);
 const result=await f.run(true);assert.equal(result.retiredThisRun,3);assert.deepEqual(f.deletes,ids.slice(2).map(id=>[id,true]));
 const again=await f.run(true);assert.equal(again.retiredThisRun,0);assert.equal(f.deletes.length,3);
});
test('refuses changed scope, unapplied ban repair, active profile, new orphan, finance links or linked row digest',async()=>{
 for(const patch of [{ban_ready:false},{unapproved_orphans:1},{active_orphans:6},{binders:0},{employer_digest:'changed'},{program_links:1},{storage_ownership:1},{targets:ids.map(id=>({id,retired:false,eligible:true,profiles:1,sessions:0,unrevoked_refresh_tokens:0}))},
 {targets:ids.map(id=>({id,retired:false,eligible:false,profiles:0,sessions:0,unrevoked_refresh_tokens:0}))},
 {targets:ids.map((id,i)=>({id:i===0?'00000000-0000-0000-0000-000000000999':id,retired:false,eligible:true,profiles:0,sessions:0,unrevoked_refresh_tokens:0}))}]) {
  const f=fixture({snapshotPatch:patch});await assert.rejects(f.run(true),/QA_AUTH_SCOPE_OR_READBACK_CHANGED/);assert.equal(f.deletes.length,0);
 }
});
test('refuses any additional foreign key linkage without modifying dependent records',async()=>{
 const f=fixture({links:[...linkRows,{key:'public.finance.owner_id',n:1}]});
 await assert.rejects(f.run(true),/QA_AUTH_HISTORICAL_REFERENCES_CHANGED/);assert.equal(f.deletes.length,0);
});
test('ordinary Auth API 500 or trusted-main movement stops before first mutation',async()=>{
 const api=fixture({failAt:ids[1]});await assert.rejects(api.run(true),/QA_AUTH_ACTIVE_API_UNCONFIRMED/);assert.equal(api.deletes.length,0);
 const moved=fixture({mainMoves:true});await assert.rejects(moved.run(true),/QA_AUTH_MAIN_CHANGED/);assert.equal(moved.deletes.length,0);
});
test('an API 404 following a hard delete does not qualify: exact five DB tombstones required',async()=>{
 const f=fixture({hardDelete:true});await assert.rejects(f.run(true),/QA_AUTH_SCOPE_OR_READBACK_CHANGED/);assert.equal(f.deletes.length,1);
});
test('residual sessions or unrevoked refresh tokens prevent completion without blind retry',async()=>{
 const f=fixture({leaveSessions:true});await assert.rejects(f.run(true),/QA_AUTH_SCOPE_OR_READBACK_CHANGED/);assert.equal(f.deletes.length,1);
});
test('lost mutation response is reconciled through independent actual tombstone receipt, never blind repeated',async()=>{
 const f=fixture({transportLost:true});const result=await f.run(true);assert.equal(result.retired,5);assert.equal(f.deletes.length,5);
});
test('catalog and snapshot queries scope the exact pins; identifiers are quoted and raw IDs never appear',()=>{
 const q=referencesSQL(scope,catalog);assert.match(q,/where "user_id" in \(select id from target_users\)/);assert.match(q,/where "owner_user_id" in \(select id from target_users\)/);
 const snapshot=snapshotSQL(scope);assert.match(snapshot,/program_enrollments/);assert.match(snapshot,/banned_until='2126-12-26 00:00:00\+00'/);assert.match(snapshot,/auth\.sessions/);assert.match(snapshot,/auth\.refresh_tokens/);
 for(const id of ids){assert.ok(!q.includes(id));assert.ok(!snapshot.includes(id));}
 assert.throws(()=>referencesSQL(scope,catalog.slice(1)),/QA_AUTH_REFERENCE_CATALOG_INVALID/);
 assert.throws(()=>referencesSQL(scope,[...catalog.slice(0,-1),{...catalog.at(-1),uuid_type:false}]),/QA_AUTH_REFERENCE_CATALOG_INVALID/);
});
const sha='a'.repeat(40);
const env={GITHUB_REPOSITORY:'elevate-for-humanity/Elevate-lms',GITHUB_WORKFLOW_REF:'elevate-for-humanity/Elevate-lms/.github/workflows/supabase-migrations.yml@refs/heads/main',
 GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_SHA:sha,EXPECTED_MIGRATION_SHA:sha,MIGRATION_SCOPE:scopeName,MIGRATION_CONFIRM:confirmation,SUPABASE_PROJECT_REF:'cuxzzpsyufcewtmicszk',SUPABASE_URL:'https://cuxzzpsyufcewtmicszk.supabase.co',GH_TOKEN:'fixture',SUPABASE_ACCESS_TOKEN:'fixture',SUPABASE_SERVICE_ROLE_KEY:'fixture',APPLY_REVIEWED_MIGRATIONS:'true',GOOGLE_RELEASE_HOLD:'false'};
test('production operation requires exact dispatch, current main, explicit scope and confirm, target and release hold clear',()=>{
 requireAdmission(env,sha,'dry-run');requireAdmission(env,sha,'apply');
 for(const p of [{GITHUB_EVENT_NAME:'workflow_call'},{GITHUB_REF:'refs/heads/other'},{EXPECTED_MIGRATION_SHA:'b'.repeat(40)},{MIGRATION_CONFIRM:''},{MIGRATION_SCOPE:'reviewed-2912'},{SUPABASE_URL:'https://somewhere.invalid'},{APPLY_REVIEWED_MIGRATIONS:'false'},{GOOGLE_RELEASE_HOLD:'true'}])
  assert.throws(()=>requireAdmission({...env,...p},sha,'apply'),/QA_AUTH_RETIREMENT_ADMISSION_DENIED/);
});
test('missing recovery point blocks before API/data mutation',async()=>{
 let adminCalls=0;
 await assert.rejects(runProtected({env,mode:'apply',readHead:()=>sha,request:async()=>({ok:true,json:async()=>({object:{sha}})}),getBackup:async()=>({databaseRecovery:'unverified_or_stale'}),makeAdmin:()=>{adminCalls++;}}),/QA_AUTH_RECOVERY_POINT_REQUIRED/);
 assert.equal(adminCalls,0);
});
test('workflow scope is manual, native rehearsal precedes protected job and dry-run precedes explicitly admitted apply',()=>{
 const workflow=readFileSync(new URL('../../.github/workflows/supabase-migrations.yml',import.meta.url),'utf8');
 const job=workflow.split('\n  retire-exact-qa-auth:\n')[1];assert.ok(job);
 assert.match(job,/needs: \[verify-trusted-source, paris-schema-qa\]/);
 assert.match(job,/github\.event_name == 'workflow_dispatch'/);
 assert.match(job,/inputs\.expected_sha != ''/);assert.match(job,/inputs\.confirm == 'RETIRE_EXACT_QA_AUTH_20261226'/);
 assert.match(job,/environment: production/);assert.match(job,/persist-credentials: false/);
 assert.ok(job.indexOf('retire-exact-orphan-auth.mjs dry-run')<job.indexOf('retire-exact-orphan-auth.mjs apply'));
 assert.doesNotMatch(job,/continue-on-error|\|\| true|supabase db push/);
});
