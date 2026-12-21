import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { applyWriteContractRepair, migration } from './apply-write-contract-repair.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const sha='a'.repeat(40);
const version='20261218060000';
const filename=version+'_add_mutation_audit_missing_columns.sql';
const original={version:'20261218190000',name:'other_already_applied'};
const recorded={version,name:migration.name};
const env={
 GITHUB_REPOSITORY:'elevate-for-humanity/Elevate-lms',GITHUB_REF:'refs/heads/main',
 GITHUB_WORKFLOW_REF:'elevate-for-humanity/Elevate-lms/.github/workflows/supabase-migrations.yml@refs/heads/main',
 GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_SHA:sha,EXPECTED_MIGRATION_SHA:sha,GH_TOKEN:'mock',
 SUPABASE_PROJECT_REF:'cuxzzpsyufcewtmicszk',SUPABASE_ACCESS_TOKEN:'mock',SUPABASE_DB_PASSWORD:'mock',
 MIGRATION_SCOPE:'repair-write-contract-060000',MIGRATION_CONFIRM:'APPLY_20261218060000',
 APPLY_REVIEWED_MIGRATIONS:'true',GOOGLE_RELEASE_HOLD:'false',
};
const expected={
 advising_requests:'email phone program_interest contact_methods questions source notification_status name',
 certiport_exam_requests:'user_id exam_title exam_name exam_category program_slug student_name student_email course_id',
 event_registrations:'phone source email name created_at updated_at user_id',
 partners:'email owner_name contact_email',
};
const columns=Object.entries(expected).flatMap(([table_name, list])=>list.split(' ').map(column_name=>({table_name,column_name,is_nullable:'YES'})));
function fixture(options={}) {
 const calls=[];
 let applied=Boolean(options.already),mainReads=0,dir;
 const request=async (url,opts)=>{
  if(url.includes('api.github.com')){
   assert.equal(opts.method,'GET');
   return {ok:true,json:async()=>({object:{sha:options.moveMain && ++mainReads>1?'b'.repeat(40):sha}})};
  }
  const {query,read_only}=JSON.parse(opts.body);
  assert.equal(read_only,true);
  let rows;
  if(query.includes('schema_migrations')) rows=options.collision?[{...recorded,name:'unexpected'}]:applied?[original,recorded]:[original];
  else if(query.includes('pg_locks')) rows=[{quiet:!options.busy,events_empty:true}];
  else if(query.includes('pg_policies'))rows=[{policies:null}];
  else if(query.includes('relrowsecurity'))rows=[{tables:['a','b','c','d'].map(n=>[n,!options.rlsOff,false,null])}];
  else if(query.includes('information_schema'))rows=options.broken?[]:columns;
  else if(query.includes('pg_index'))rows=[{event_unique:true}];
  else throw Error('Unexpected query');
  return {ok:true,json:async()=>rows};
 };
 const runCLI=(args)=>{
  dir=args[args.indexOf('--workdir')+1]; calls.push(args);
  const folder=join(dir,'supabase','migrations');
  if(args[0]==='migration') writeFileSync(join(folder,original.version+'_'+original.name+'.sql'),'-- historic');
  if(args[0]==='db'){
   assert.equal(existsSync(join(folder,filename)),true);
   assert.ok(args.includes('--include-all'));
   if(args.includes('--dry-run')) return options.extra?'20261219000000_unapproved.sql '+filename:filename;
   applied=true;
  }
  return '';
 };
 const getBackup=async ()=>{
  calls.push(['backup']);
  return {databaseRecovery:options.stale?'unverified_or_stale':'recent_recovery_point',latestRecoveryPoint:'mock'};
 };
 return {run:(patch={})=>applyWriteContractRepair({root,env:{...env,...patch},request,getBackup,runCLI,readHead:()=>sha}),
  calls,isApplied:()=>applied,tempExists:()=>Boolean(dir&&existsSync(dir))};
}
test('only one pinned remote migration; backup required before write and receipt/policy/column readback after',async()=>{
 const f=fixture(); const result=await f.run();
 assert.equal(result.outcome,'applied_verified');
 assert.deepEqual(f.calls.map(x=>x[0]),['link','migration','db','backup','db']);
 assert.equal(f.tempExists(),false);
});
test('existing matching receipt is only read and returns verified no-op',async()=>{
 const f=fixture({already:true});assert.equal((await f.run()).outcome,'already_applied_verified');assert.deepEqual(f.calls,[]);
});
test('stale backup, moving main, extra pending SQL, busy tables, missing RLS or receipt collision prevent all writes',async()=>{
 for(const o of [{stale:true},{moveMain:true},{extra:true},{busy:true},{rlsOff:true},{collision:true}]){
  const f=fixture(o);await assert.rejects(f.run());assert.equal(f.isApplied(),false);assert.equal(f.tempExists(),false);
 }
});
test('hold, fork, branch, unexpected target, whitespace confirmation, or different scope stop before CLI',async()=>{
 for(const p of [{GOOGLE_RELEASE_HOLD:'true'},{GITHUB_REPOSITORY:'other/fork'},{GITHUB_REF:'refs/heads/dev'},{SUPABASE_PROJECT_REF:'other'},{MIGRATION_CONFIRM:'APPLY_20261218060000 '},{MIGRATION_SCOPE:'reviewed-2912'},{EXPECTED_MIGRATION_SHA:'b'.repeat(40)},{GITHUB_WORKFLOW_REF:'other/workflow'},{GITHUB_EVENT_NAME:'pull_request'}]){
  const f=fixture();await assert.rejects(f.run(p),/ADMISSION_DENIED/);assert.deepEqual(f.calls,[]);
 }
});
test('readback error fails visibly; no silent successful apply',async()=>{
 const f=fixture({broken:true});await assert.rejects(f.run(),/READBACK_FAILED/);assert.equal(f.isApplied(),true);assert.equal(f.tempExists(),false);
});
test('new schema-only job and existing release path retain separate permissions and production gates',async()=>{
 const y=await readFile(join(root,'.github/workflows/supabase-migrations.yml'),'utf8');
 const qa=y.split('\n  write-contract-rehearsal:\n')[1].split('\n  apply-write-contract-repair:\n')[0];
 const manual=y.split('\n  apply-write-contract-repair:\n')[1];
 const legacy=y.split('\n  supabase-migrations:\n')[1].split('\n  write-contract-rehearsal:\n')[0];
 assert.doesNotMatch(qa,/environment:|secrets\./);
 assert.match(qa,/exact write-contract migration rehearses/);
 assert.match(manual,/needs: \[verify-trusted-source, write-contract-rehearsal\]/);
 assert.match(manual,/environment: production/);
 assert.match(manual,/inputs\.expected_sha != ''/);
 assert.match(manual,/GOOGLE_RELEASE_HOLD == 'false'/);
 assert.match(y,/group: supabase-production-migrations/);
 assert.match(legacy,/release-approved-google-web\.yml@refs\/heads\/main/);
 assert.match(legacy,/test "\$MIGRATION_SCOPE" = 'reviewed-2912'/);
});
