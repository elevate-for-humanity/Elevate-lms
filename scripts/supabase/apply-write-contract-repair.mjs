import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkDatabaseRecovery } from '../gcp/check-database-recovery.mjs';
import { runReviewedCLI, validateReviewedDryRun } from './reviewed-stabilization-migrations.mjs';

const repository = 'elevate-for-humanity/Elevate-lms';
const workflow = repository + '/.github/workflows/supabase-migrations.yml@refs/heads/main';
const project = 'cuxzzpsyufcewtmicszk';
export const migration = Object.freeze({
  version:'20261218060000', name:'add_mutation_audit_missing_columns',
  sha256:'2b43687579e6ea36a773725269242dfe564c055dc48df71266bee8f052cf4afb',
});
const filename = migration.version + '_' + migration.name + '.sql';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const historySQL = 'select version,name from supabase_migrations.schema_migrations order by version';
const relations = "'public.advising_requests'::regclass,'public.certiport_exam_requests'::regclass,'public.event_registrations'::regclass,'public.partners'::regclass";
const predicateSQL = "select not exists(select 1 from pg_locks where relation in (" + relations + ") and pid <> pg_backend_pid() and (not granted or mode in ('ShareLock','ShareRowExclusiveLock','ExclusiveLock','AccessExclusiveLock'))) as quiet, not exists (select 1 from public.event_registrations) as events_empty";
const policySQL = "select jsonb_agg(jsonb_build_array(c.relname,c.relrowsecurity,c.relforcerowsecurity,c.relacl) order by c.relname) as tables from pg_class c where c.oid in (" + relations + ")";
const policyDefinitionsSQL = "select jsonb_agg(to_jsonb(p) order by tablename,policyname) as policies from pg_policies p where schemaname='public' and tablename in ('advising_requests','certiport_exam_requests','event_registrations','partners')";
const wanted = {
  advising_requests:['email','phone','program_interest','contact_methods','questions','source','notification_status','name'],
  certiport_exam_requests:['user_id','exam_title','exam_name','exam_category','program_slug','student_name','student_email','course_id'],
  event_registrations:['phone','source','email','name','created_at','updated_at'],
  partners:['email'],
};
const schemaSQL = "select table_name,column_name,is_nullable from information_schema.columns where table_schema='public' and table_name in ('advising_requests','certiport_exam_requests','event_registrations','partners')";
const indexSQL = "select exists(select 1 from pg_index i where i.indexrelid=to_regclass('public.event_registrations_event_email_unique') and i.indrelid='public.event_registrations'::regclass and i.indisvalid and i.indisunique and i.indpred is null and (select array_agg(a.attname::text order by k.pos) from unnest(i.indkey) with ordinality k(num,pos) join pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.num)=array['event_id','email']) as event_unique";

export function requireIdentity(env, head) {
  if (env.GITHUB_REPOSITORY !== repository || env.GITHUB_WORKFLOW_REF !== workflow ||
      env.GITHUB_REF !== 'refs/heads/main' || env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
      !/^[a-f0-9]{40}$/.test(head) || env.GITHUB_SHA !== head || env.EXPECTED_MIGRATION_SHA !== head ||
      env.MIGRATION_SCOPE !== 'repair-write-contract-060000' ||
      env.MIGRATION_CONFIRM !== 'APPLY_20261218060000' || env.APPLY_REVIEWED_MIGRATIONS !== 'true' ||
      env.GOOGLE_RELEASE_HOLD !== 'false' || env.SUPABASE_PROJECT_REF !== project ||
      !env.GH_TOKEN?.trim() || !env.SUPABASE_ACCESS_TOKEN?.trim() || !env.SUPABASE_DB_PASSWORD?.trim()) {
    throw Error('MUTATION_REPAIR_ADMISSION_DENIED');
  }
}
export function normalizeHistory(rows) {
  if (!Array.isArray(rows) || rows.some(row => !/^\d{14,17}$/.test(row.version) || typeof row.name !== 'string') ||
      new Set(rows.map(row => row.version)).size !== rows.length) throw Error('MUTATION_REPAIR_HISTORY_INVALID');
  if (rows.some(row => (row.version === migration.version) !== (row.name === migration.name))) {
    throw Error('MUTATION_REPAIR_HISTORY_COLLISION');
  }
  return rows.map(({version,name})=>({version,name})).sort((a,b)=>a.version.localeCompare(b.version));
}
export function verifyReadback(columns, index) {
  if (!Object.entries(wanted).every(([t,cols])=>cols.every(c=>columns.some(r=>r.table_name===t&&r.column_name===c))) ||
      ![['event_registrations','user_id'],['partners','owner_name'],['partners','contact_email']].every(
        ([t,c])=>columns.some(r=>r.table_name===t&&r.column_name===c&&r.is_nullable==='YES')) ||
      index?.event_unique !== true) throw Error('MUTATION_REPAIR_READBACK_FAILED');
}
export async function applyWriteContractRepair({env=process.env,root=process.cwd(),request=fetch,
  getBackup=checkDatabaseRecovery,runCLI=runReviewedCLI,
  readHead=()=>execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()}={}) {
  const head=readHead();
  requireIdentity(env,head);
  const source=await readFile(join(root,'supabase','migrations',filename));
  if(sha256(source)!==migration.sha256) throw Error('MUTATION_REPAIR_SOURCE_HASH_MISMATCH');
  async function json(url,token,query) {
    const headers={Authorization:'Bearer '+token,Accept:'application/json'};
    if(query) headers['Content-Type']='application/json';
    const response=await request(url,{headers,redirect:'error',signal:AbortSignal.timeout(30000),
      ...(query?{method:'POST',body:JSON.stringify({query,read_only:true})}:{method:'GET'})});
    if(!response.ok) throw Error('MUTATION_REPAIR_METADATA_FAILED');
    return await response.json();
  }
  const read=async query=>{
    const result=await json('https://api.supabase.com/v1/projects/'+project+'/database/query',env.SUPABASE_ACCESS_TOKEN,query);
    if(!Array.isArray(result)) throw Error('MUTATION_REPAIR_METADATA_INVALID');
    return result;
  };
  const main=async ()=>{
    const response=await json('https://api.github.com/repos/'+repository+'/git/ref/heads/main',env.GH_TOKEN);
    if(response.object?.sha!==head || readHead()!==head) throw Error('MUTATION_REPAIR_MAIN_MOVED');
  };
  const history=async ()=>normalizeHistory(await read(historySQL));
  const policies=async ()=>{
    const [{tables}={}]=await read(policySQL);
    const [{policies: definitions}={}]=await read(policyDefinitionsSQL);
    if(tables?.length!==4 || tables.some(t=>t[1]!==true) || definitions===undefined) throw Error('MUTATION_REPAIR_POLICY_BASELINE_FAILED');
    return JSON.stringify([tables,definitions]);
  };
  const preconditions=async ()=>{
    const [row]=await read(predicateSQL);
    if(row?.quiet!==true || row.events_empty!==true) throw Error('MUTATION_REPAIR_LIVE_PRECONDITIONS_FAILED');
  };
  await main();
  const before=await history();
  const baseline=await policies();
  async function verify(expected) {
    if(JSON.stringify(await history())!==JSON.stringify(expected) || await policies()!==baseline)
      throw Error('MUTATION_REPAIR_HISTORY_OR_POLICY_CHANGED');
    verifyReadback(await read(schemaSQL),(await read(indexSQL))[0]);
  }
  if(before.some(row=>row.version===migration.version)) {
    await verify(before);
    return {outcome:'already_applied_verified',version:migration.version,sha256:migration.sha256,source:head};
  }
  await preconditions();
  const dir=await mkdtemp(join(tmpdir(),'elevate-single-migration-'));
  const staged=join(dir,'supabase','migrations');
  const cli=args=>runCLI([...args,'--workdir',dir,'--yes'],{env});
  try {
    await mkdir(staged,{recursive:true});
    await writeFile(join(dir,'supabase','config.toml'),'project_id = "'+project+'"\n');
    cli(['link','--project-ref',project]);
    cli(['migration','fetch','--remote']);
    const files=(await readdir(staged)).sort();
    const versions=files.map(file=>file.match(/^(\d{14,17})_[a-zA-Z0-9_-]+\.sql$/)?.[1]);
    if(JSON.stringify(versions.sort())!==JSON.stringify(before.map(row=>row.version).sort()))
      throw Error('MUTATION_REPAIR_CLI_HISTORY_MISMATCH');
    await writeFile(join(staged,filename),source,{flag:'wx'});
    const expectedFiles=[...files,filename].sort();
    const args=['db','push','--remote','--skip-vault',...(before.some(row=>row.version>migration.version)?['--include-all']:[])];
    validateReviewedDryRun(cli([...args,'--dry-run']),[migration]);
    const backup=await getBackup({env:{SUPABASE_PROJECT_ID:project,SUPABASE_ACCESS_TOKEN:env.SUPABASE_ACCESS_TOKEN},request});
    if(backup.databaseRecovery!=='recent_recovery_point') throw Error('MUTATION_REPAIR_RECOVERY_POINT_REQUIRED');
    await main();
    if(JSON.stringify(await history())!==JSON.stringify(before) || await policies()!==baseline)
      throw Error('MUTATION_REPAIR_HISTORY_OR_POLICY_CHANGED');
    await preconditions();
    if(JSON.stringify((await readdir(staged)).sort())!==JSON.stringify(expectedFiles) ||
        sha256(await readFile(join(staged,filename)))!==migration.sha256)
      throw Error('MUTATION_REPAIR_STAGED_FILES_CHANGED');
    cli(args);
    await verify(normalizeHistory([...before,{version:migration.version,name:migration.name}]));
    return {outcome:'applied_verified',version:migration.version,sha256:migration.sha256,source:head,recoveryPoint:backup.latestRecoveryPoint};
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  applyWriteContractRepair().then(result=>console.log(JSON.stringify(result))).catch(error=>{
    console.error(/^MUTATION_REPAIR_[A-Z_]+$/.test(error?.message) ? error.message : 'MUTATION_REPAIR_STOPPED_VERIFY_HISTORY_BEFORE_RETRY');
    process.exitCode=1;
  });
}
