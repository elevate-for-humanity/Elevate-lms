import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { verifyRetiredAuth } from './verify-retired-auth.mjs';
import { checkDatabaseRecovery } from '../gcp/check-database-recovery.mjs';

const repository='elevate-for-humanity/Elevate-lms';
const project='cuxzzpsyufcewtmicszk';
const projectUrl='https://'+project+'.supabase.co';
const workflow=repository+'/.github/workflows/supabase-migrations.yml@refs/heads/main';
export const scopeName='retire-exact-qa-auth-20261226';
export const confirmation='RETIRE_EXACT_QA_AUTH_20261226';
const banVersion='20261226001729';
const banName='auth_finite_ban_repair';
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const digest=(value,algorithm='sha256')=>createHash(algorithm).update(value).digest('hex');

// Exact owner-approved identities: only one-way random UUID fingerprints
// are checked into this public repository. No emails, raw IDs or payloads.
// The individual pins permit a safe retry after a partial soft retirement.
export const approvedScope=Object.freeze({
 identityDigests:Object.freeze([
  '0b3154337d82717fb1fa8f60bc486fca19f8e6b2d55533f213e9cd883ac95996',
  '0c311c9f78ffce159229ffa9c81487fbebe3b986eea511358e04b16ad75c298b',
  '6b0bc57f055a46ad6b29a97679ce77b481c6afabb6b237a448357cff2d49b915',
  'bef58b5bf6eeeeebbc4a0e4b2bb422490a6c7f2d82b3446a6ccebf1ceb06fb5e',
  'e52963e4931bb23d28a43c179ca44ef5d0950ac3c6de6db0bb68130e9a255001',
 ]),
 fingerprint:'1d598f6308f67c06b4382a46f54c6988',
 binderDigest:'6b0fe0310218adc465d4058593c163be',
 employerDigest:'6e51ef726a0dddaeccffceaf8e287259',
});
const expectedLinks=Object.freeze({'public.digital_binders.user_id':1,'public.employers.owner_user_id':1});
const cutoff='2026-12-13 00:00:00+00';
function pins(scope) {
 if(!scope || !Array.isArray(scope.identityDigests) || scope.identityDigests.length!==5 ||
  new Set(scope.identityDigests).size!==5 || scope.identityDigests.some(x=>!/^([0-9a-f]{64})$/.test(x)) ||
  !/^[0-9a-f]{32}$/.test(scope.fingerprint))throw Error('QA_AUTH_SCOPE_PIN_INVALID');
 return 'ARRAY['+scope.identityDigests.map(value=>"'"+value+"'").join(',')+']';
}
function targetCTE(scope) {
 return "with target_users as (select u.id from auth.users u where encode(sha256(convert_to(u.id::text,'UTF8')),'hex')=ANY("+pins(scope)+")) ";
}
export function snapshotSQL(scope) {
 return targetCTE(scope)+`select jsonb_build_object(
 'ban_ready',exists(select 1 from supabase_migrations.schema_migrations where version='${banVersion}' and name='${banName}')
    and not exists(select 1 from auth.users where deleted_at is null and banned_until='infinity'::timestamptz)
    and (select count(*)=2 from auth.users u join public.profiles p on p.id=u.id
      where encode(sha256(convert_to(u.id::text,'UTF8')),'hex') in (
      '0253682223edb29cd045a4e6385823136b361f87c00658ee42f3af3fa74a18ca',
      '277505ada8c441be8bc54f9159a1c02d2bbffbb3955627565fa4dfa1e09069d7')
      and u.deleted_at is null and u.banned_until='2126-12-26 00:00:00+00'::timestamptz
      and p.role::text='student' and p.status='archived' and p.suspended is true and p.is_active is false and p.enrollment_status='suspended'),
 'targets',coalesce((select jsonb_agg(jsonb_build_object('id',u.id,
    'retired',u.deleted_at is not null,
    'eligible',u.deleted_at is null and lower(u.email) like '%@qa.invalid' and u.email_confirmed_at is not null
      and nullif(u.phone,'') is null and u.role='authenticated' and u.aud='authenticated'
      and u.is_super_admin is not true and u.is_anonymous is not true and u.is_sso_user is not true
      and (u.last_sign_in_at is null or u.last_sign_in_at<'${cutoff}'::timestamptz)
      and (select count(*) from auth.identities i where i.user_id=u.id and i.provider='email')=1
      and not exists(select 1 from auth.identities i where i.user_id=u.id and i.provider<>'email')
      and not exists(select 1 from auth.sessions s where s.user_id=u.id and (s.created_at>='${cutoff}'::timestamptz or s.updated_at>='${cutoff}'::timestamptz))
      and not exists(select 1 from auth.refresh_tokens r where r.user_id=u.id::text and r.updated_at>='${cutoff}'::timestamptz),
    'profiles',(select count(*) from public.profiles p where p.id=u.id),
    'sessions',(select count(*) from auth.sessions s where s.user_id=u.id),
    'unrevoked_refresh_tokens',(select count(*) from auth.refresh_tokens r where r.user_id=u.id::text and r.revoked is not true)
   ) order by u.id) from auth.users u join target_users t on t.id=u.id),'[]'::jsonb),
 'active_orphans',(select count(*) from auth.users u where u.deleted_at is null and not exists(select 1 from public.profiles p where p.id=u.id)),
 'unapproved_orphans',(select count(*) from auth.users u where u.deleted_at is null and not exists(select 1 from public.profiles p where p.id=u.id) and not exists(select 1 from target_users t where t.id=u.id)),
 'binders',(select count(*) from public.digital_binders d join target_users t on d.user_id=t.id),
 'binder_digest',(select md5(coalesce(string_agg(to_jsonb(d)::text,E'\\n' order by to_jsonb(d)::text),'')) from public.digital_binders d join target_users t on d.user_id=t.id),
 'employers',(select count(*) from public.employers e join target_users t on e.owner_user_id=t.id),
 'employer_digest',(select md5(coalesce(string_agg(to_jsonb(e)::text,E'\\n' order by to_jsonb(e)::text),'')) from public.employers e join target_users t on e.owner_user_id=t.id),
 'program_links',(select count(*) from public.program_enrollments e join target_users t on e.user_id=t.id or e.student_id=t.id),
 'storage_ownership',(select count(*) from storage.objects o join target_users t on o.owner::text=t.id::text or o.owner_id=t.id::text)
 ) as snapshot`;
}

// Inventory every actual non-Auth FK to auth.users.id. Never delete a
// dependent row, and refuse extra, composite or non-UUID link shapes.
export const referenceCatalogSQL=`select distinct n.nspname schema_name, rel.relname table_name,
  a.attname column_name, a.atttypid='uuid'::regtype uuid_type,
  cardinality(k.conkey)=1 and cardinality(k.confkey)=1 and b.attname='id' exact_identity
 from pg_constraint k join pg_class rel on rel.oid=k.conrelid
 join pg_namespace n on n.oid=rel.relnamespace
 join lateral unnest(k.conkey,k.confkey) cols(a_id,b_id) on true
 join pg_attribute a on a.attrelid=k.conrelid and a.attnum=cols.a_id
 join pg_attribute b on b.attrelid=k.confrelid and b.attnum=cols.b_id
 where k.contype='f' and k.confrelid='auth.users'::regclass and n.nspname<>'auth'
 order by schema_name,table_name,column_name`;
function name(row) { return [row.schema_name,row.table_name,row.column_name].join('.'); }
function quoteIdentifier(value) {
 if(typeof value!=='string'|| !value || value.includes('\0'))throw Error('QA_AUTH_REFERENCE_CATALOG_INVALID');
 return '"'+value.replace(/"/g,'""')+'"';
}
function quoteLiteral(value) { return "'"+value.replace(/'/g,"''")+"'"; }
export function referencesSQL(scope,catalog) {
 if(!Array.isArray(catalog)||catalog.length<687||catalog.some(r=>r.uuid_type!==true||r.exact_identity!==true)||
   new Set(catalog.map(name)).size!==catalog.length||Object.keys(expectedLinks).some(key=>!catalog.some(r=>name(r)===key)))
   throw Error('QA_AUTH_REFERENCE_CATALOG_INVALID');
 return targetCTE(scope)+'select key,n from ('+catalog.map(r=>
  'select '+quoteLiteral(name(r))+' as key,count(*) as n from '+quoteIdentifier(r.schema_name)+'.'+quoteIdentifier(r.table_name)
   +' where '+quoteIdentifier(r.column_name)+' in (select id from target_users)').join(' union all ')+') refs where n>0 order by key';
}
function verifyLinks(rows) {
 if(!Array.isArray(rows)||rows.length!==2||new Set(rows.map(r=>r.key)).size!==2||
   rows.some(r=>!Object.hasOwn(expectedLinks,r.key)||Number(r.n)!==expectedLinks[r.key]))
  throw Error('QA_AUTH_HISTORICAL_REFERENCES_CHANGED');
}
export function validateSnapshot(s,scope) {
 pins(scope);
 if(!s||s.ban_ready!==true||!Array.isArray(s.targets)||s.targets.length!==5||
    s.targets.some(row=>!uuidPattern.test(row.id||'')||typeof row.retired!=='boolean'||row.profiles!==0||
      !Number.isSafeInteger(row.sessions)||row.sessions<0||!Number.isSafeInteger(row.unrevoked_refresh_tokens)||row.unrevoked_refresh_tokens<0||
      (row.retired?(row.sessions!==0||row.unrevoked_refresh_tokens!==0):row.eligible!==true))||
    new Set(s.targets.map(row=>row.id)).size!==5||
    JSON.stringify(s.targets.map(row=>digest(row.id)).sort())!==JSON.stringify([...scope.identityDigests].sort())||
    digest(s.targets.map(row=>row.id).sort().join(','),'md5')!==scope.fingerprint||
    s.active_orphans!==s.targets.filter(row=>!row.retired).length||s.unapproved_orphans!==0||
    s.binders!==1||s.employers!==1||s.binder_digest!==scope.binderDigest||s.employer_digest!==scope.employerDigest||s.program_links!==0||s.storage_ownership!==0)
  throw Error('QA_AUTH_SCOPE_OR_READBACK_CHANGED');
 return s.targets.slice().sort((a,b)=>a.id.localeCompare(b.id));
}
async function activeReceipt(admin,id) {
 let result;try{result=await admin.getUserById(id);}catch{throw Error('QA_AUTH_ACTIVE_API_UNCONFIRMED');}
 const u=result?.data?.user;
 if(result?.error||!u||u.id!==id||u.deleted_at||
   typeof u.email!=='string'||!u.email.toLowerCase().endsWith('@qa.invalid')||!u.email_confirmed_at||
   u.phone||u.role!=='authenticated'||u.aud!=='authenticated'||u.is_anonymous===true)
  throw Error('QA_AUTH_ACTIVE_API_UNCONFIRMED');
}
export async function retireExactOrphans({read,admin,scope=approvedScope,apply=false,verifyMain=async()=>{}}) {
 const snapshot=async()=>{
  const rows=await read(snapshotSQL(scope));
  if(!Array.isArray(rows)||rows.length!==1)throw Error('QA_AUTH_METADATA_INVALID');
  return validateSnapshot(rows[0].snapshot,scope);
 };
 const refs=async()=> {
  const catalog=await read(referenceCatalogSQL);
  verifyLinks(await read(referencesSQL(scope,catalog)));
 };
 await verifyMain();
 const initial=await snapshot();
 await refs();
 for(const row of initial) {
  if(row.retired) await verifyRetiredAuth(admin,row.id);
  else await activeReceipt(admin,row.id);
 }
 if(!apply)return {mode:'dry-run',approved:5,pending:initial.filter(row=>!row.retired).length,alreadyRetired:initial.filter(row=>row.retired).length,linkedRecordsPreserved:true};
 let retiredThisRun=0;
 const retired=new Set(initial.filter(row=>row.retired).map(row=>row.id));
 for(const row of initial) {
  if(row.retired)continue;
  await verifyMain();
  const before=await snapshot();
  if(before.some(r=>r.retired!==retired.has(r.id)))throw Error('QA_AUTH_SCOPE_OR_READBACK_CHANGED');
  await activeReceipt(admin,row.id);
  // No substitute operation, no raw SQL delete, no linked-row changes.
  // The official admin API is the only mutating path.
  try { await admin.deleteUser(row.id,true); } catch { /* reconcile exact readback, never retry blindly */ }
  try { await verifyRetiredAuth(admin,row.id); } catch { throw Error('QA_AUTH_SOFT_DELETE_UNCONFIRMED'); }
  retired.add(row.id);
  const after=await snapshot();
  if(after.some(r=>r.retired!==retired.has(r.id)))throw Error('QA_AUTH_SOFT_DELETE_UNCONFIRMED');
  retiredThisRun+=1;
 }
 await refs();
 const final=await snapshot();
 if(final.some(row=>!row.retired))throw Error('QA_AUTH_RETIREMENT_INCOMPLETE');
 for(const row of final)await verifyRetiredAuth(admin,row.id);
 return {mode:'apply',approved:5,retiredThisRun,retired:5,activeOrphans:0,linkedRecordsPreserved:true};
}

export function requireAdmission(env,head,mode) {
 if(!['dry-run','apply'].includes(mode)||env.GITHUB_REPOSITORY!==repository||env.GITHUB_WORKFLOW_REF!==workflow||
   env.GITHUB_REF!=='refs/heads/main'||env.GITHUB_EVENT_NAME!=='workflow_dispatch'||
   !/^[a-f0-9]{40}$/.test(head)||env.GITHUB_SHA!==head||env.EXPECTED_MIGRATION_SHA!==head||
   env.MIGRATION_SCOPE!==scopeName||env.MIGRATION_CONFIRM!==confirmation||
   env.SUPABASE_PROJECT_REF!==project||env.SUPABASE_URL!==projectUrl||!env.GH_TOKEN?.trim()||
   !env.SUPABASE_ACCESS_TOKEN?.trim()||!env.SUPABASE_SERVICE_ROLE_KEY?.trim()||
   (mode==='apply'&&env.APPLY_REVIEWED_MIGRATIONS!=='true')||(env.APPLY_REVIEWED_MIGRATIONS==='true'&&env.GOOGLE_RELEASE_HOLD!=='false'))
  throw Error('QA_AUTH_RETIREMENT_ADMISSION_DENIED');
}
export async function runProtected({env=process.env,mode=process.argv[2],request=fetch,
 readHead=()=>execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
 getBackup=checkDatabaseRecovery,makeAdmin}={}) {
 const head=readHead();
 requireAdmission(env,head,mode);
 const json=async(url,token,query)=>{
  let response;try{response=await request(url,{headers:{Authorization:'Bearer '+token,Accept:'application/json',...(query?{'Content-Type':'application/json'}:{})},redirect:'error',signal:AbortSignal.timeout(90000),...(query?{method:'POST',body:JSON.stringify({query,read_only:true})}:{method:'GET'})});}
  catch{throw Error('QA_AUTH_METADATA_FAILED');}
  if(!response.ok)throw Error('QA_AUTH_METADATA_FAILED');
  try{return await response.json();}catch{throw Error('QA_AUTH_METADATA_INVALID');}
 };
 const verifyMain=async()=>{
  const current=await json('https://api.github.com/repos/'+repository+'/git/ref/heads/main',env.GH_TOKEN);
  if(current.object?.sha!==head||readHead()!==head)throw Error('QA_AUTH_MAIN_CHANGED');
 };
 await verifyMain();
 if(mode==='apply') {
  const backup=await getBackup({env:{SUPABASE_PROJECT_ID:project,SUPABASE_ACCESS_TOKEN:env.SUPABASE_ACCESS_TOKEN},request});
  if(backup.databaseRecovery!=='recent_recovery_point')throw Error('QA_AUTH_RECOVERY_POINT_REQUIRED');
 }
 const read=query=>json('https://api.supabase.com/v1/projects/'+project+'/database/query',env.SUPABASE_ACCESS_TOKEN,query);
 if(!makeAdmin) {
  const {createClient}=await import('@supabase/supabase-js');
  makeAdmin=()=>createClient(projectUrl,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{autoRefreshToken:false,persistSession:false}}).auth.admin;
 }
 return retireExactOrphans({read,admin:makeAdmin(),scope:approvedScope,apply:mode==='apply',verifyMain});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 runProtected().then(result=>console.log(JSON.stringify(result))).catch(error=>{
   console.error(/^QA_AUTH_[A-Z_]+$/.test(error?.message||'')?error.message:'QA_AUTH_RETIREMENT_FAILED');
   process.exitCode=1;
 });
