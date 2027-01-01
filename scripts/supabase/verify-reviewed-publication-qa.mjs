import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {stateQuery,validateReviewedSchema} from './reviewed-stabilization-migrations.mjs';

export const qaProject='isdgjcdabhxxozarmxta';
export const migrationName='qa_require_website_publication_actor';
export const migrationPath='scripts/qa/migrations/20261129155407_qa_require_website_publication_actor.sql';
export const migrationHash='99fe439fa0c031c4255da73ab155179bad3c3217b22a8cb141a4140d1e8abe90';
export const preflightQuery=`select jsonb_build_object(
 'identity',(select array_agg(project_ref order by project_ref) from private.qa_environment_identity),
 'null_actors',(select count(*) from public.website_revisions where user_id is null),
 'active_operations',(select count(*) from pg_stat_activity where pid<>pg_backend_pid() and state<>'idle'
  and (query ilike '%qa_require_website_publication_actor%' or query ilike '%guard_website_publication_cutover%' or query ilike '%capture_website_publication_intent%')),
 'ledger',(select coalesce(jsonb_agg(jsonb_build_object('version',version,'name',name)),'[]'::jsonb)
  from supabase_migrations.schema_migrations where name='qa_require_website_publication_actor'),
 'original_alias',(select count(*) from supabase_migrations.schema_migrations where version='20261129151952' and name='isolate_website_published_snapshots')
) as qa_preflight`;
export const coverageQuery="select count(*) as missing_publication_snapshots from public.user_websites w where w.is_published is true and not exists(select 1 from public.website_publications p where p.website_id=w.id)";
const countIs=(value,expected)=>(typeof value==='number'||(typeof value==='string'&&/^(0|[1-9]\d*)$/.test(value)))&&Number.isSafeInteger(Number(value))&&Number(value)===expected;
function validateLocal(env,head,source){
 if(env.GITHUB_REPOSITORY!=='elevate-for-humanity/Elevate-lms'||env.GITHUB_REF!=='refs/heads/main'||
 env.GITHUB_EVENT_NAME!=='workflow_dispatch'||!/^[a-f0-9]{40}$/.test(env.GITHUB_SHA||'')||
 env.EXPECTED_MIGRATION_SHA!==head||!env.GH_TOKEN?.trim()||
 !env.SUPABASE_ACCESS_TOKEN?.trim()||env.MIGRATION_SCOPE!=='reviewed-2912'||env.APPLY_REVIEWED_MIGRATIONS!=='true'||env.MIGRATION_CONFIRM!=='APPLY_PRODUCTION')throw Error('QA_PUBLICATION_TRUSTED_RELEASE_REQUIRED');
 if(createHash('sha256').update(source).digest('hex')!==migrationHash)throw Error('QA_PUBLICATION_SOURCE_HASH_MISMATCH');
}
export function validatePreflight(value){
 if(!value||JSON.stringify(value.identity)!==JSON.stringify([qaProject])||!countIs(value.null_actors,0)||
 !countIs(value.active_operations,0)||!countIs(value.original_alias,1)||!Array.isArray(value.ledger)||value.ledger.length>1||
 value.ledger.some(row=>row.name!==migrationName||!/^\d{14,17}$/.test(row.version||'')))throw Error('QA_PUBLICATION_PREFLIGHT_FAILED');
 return value.ledger;
}
// Release window (owner ruling, Dec 27, 2026 — the same ruling the
// verify-trusted-source job in supabase-migrations.yml already
// honors): the director pins the newest completed-green build, which
// is essentially never the branch tip at dispatch, so the run's
// GITHUB_SHA (the tip when the controller was dispatched) cannot be
// required to equal the pinned checkout. Until Dec 28 this step did
// require exactly that, so every pinned release whose dispatch was
// followed by any landing failed QA_PUBLICATION_TRUSTED_RELEASE_REQUIRED
// before a single check ran (controllers 52298676142 and 52379998334).
// The trust property is unchanged — the checked-out source must be
// immutable main history — and is proven the same way the sibling job
// proves it: the pinned head must be an ancestor of (or identical to)
// the live main tip, read fresh from the API. Anything else — a
// forked, rewritten or never-merged revision — fails exactly as
// before.
async function verifyPinnedSourceTrusted({env,head}){
 const repository='elevate-for-humanity/Elevate-lms';
 const headers={Authorization:'Bearer '+env.GH_TOKEN,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'};
 try{
  const refResponse=await fetch(`https://api.github.com/repos/${repository}/git/ref/heads/main`,{headers,redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!refResponse.ok)throw Error('QA_PUBLICATION_TRUSTED_RELEASE_REQUIRED');
  const liveMainSha=(await refResponse.json())?.object?.sha;
  if(liveMainSha===head)return;
  if(!/^[a-f0-9]{40}$/.test(liveMainSha||''))throw Error('QA_PUBLICATION_TRUSTED_RELEASE_REQUIRED');
  const cmpResponse=await fetch(`https://api.github.com/repos/${repository}/compare/${head}...${liveMainSha}`,{headers,redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!cmpResponse.ok)throw Error('QA_PUBLICATION_TRUSTED_RELEASE_REQUIRED');
  const status=(await cmpResponse.json())?.status;
  if(status!=='ahead'&&status!=='identical')throw Error('QA_PUBLICATION_TRUSTED_RELEASE_REQUIRED');
 }catch(error){
  if(error?.message==='QA_PUBLICATION_TRUSTED_RELEASE_REQUIRED')throw error;
  throw Error('QA_PUBLICATION_TRUSTED_RELEASE_REQUIRED');
 }
}
// Owner order (Elizabeth Greene, Dec 23, 2026): QA publication no longer
// requires exact-commit CI success; verifyCI stays injectable for tests.
export async function verifyReviewedPublicationQA({env=process.env,root=process.cwd(),request=fetch,
 readSource=()=>readFile(join(root,migrationPath)),getHead=()=>execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),
 verifyCI=async()=>{},verifySource=null,timeoutMs=60000}={}){
 // Complete local identity and byte verification before any network call.
 const source=await readSource();const head=getHead();validateLocal(env,head,source);
 await (verifySource??(()=>verifyPinnedSourceTrusted({env,head})))();
 await verifyCI();
 async function api(path,body,status){
  let response;
  try{response=await request(`https://api.supabase.com/v1/projects/${qaProject}/database/${path}`,{
   method:'POST',redirect:'error',headers:{Authorization:'Bearer '+env.SUPABASE_ACCESS_TOKEN,'Content-Type':'application/json'},
   body:JSON.stringify(body),signal:AbortSignal.timeout(Math.min(timeoutMs,60000))});}
  catch{throw Error('QA_PUBLICATION_API_UNCERTAIN_STOP_NO_RETRY');}
  if(response.status!==status)throw Error('QA_PUBLICATION_API_HTTP_'+response.status);
  try{return await response.json();}catch{throw Error('QA_PUBLICATION_API_RESPONSE_INVALID');}
 }
 async function query(sql){const result=await api('query',{query:sql,read_only:true},201);if(!Array.isArray(result))throw Error('QA_PUBLICATION_QUERY_SHAPE_INVALID');return result;}
 let ledger=validatePreflight((await query(preflightQuery))[0]?.qa_preflight);
 const originalVersion=ledger[0]?.version;
 const applied=ledger.length===0;
 if(applied){
  // Recheck exact main/CI immediately before the single write. No retry follows
  // an uncertain response: a later invocation reconciles authoritative history.
  await verifyCI();
  const result=await api('migrations',{name:migrationName,query:source.toString('utf8')},200);
  // The native apply endpoint answers 200 with a JSON array of the applied
  // statements' result rows (empty when the migration ends in DDL). That body
  // is never authoritative: the ledger re-read below is. Any other shape is
  // rejected closed.
  if(!Array.isArray(result))throw Error('QA_PUBLICATION_APPLY_RESPONSE_INVALID');
 }
 ledger=validatePreflight((await query(preflightQuery))[0]?.qa_preflight);
 if(ledger.length!==1)throw Error('QA_PUBLICATION_LEDGER_RECEIPT_MISSING');
 if(originalVersion&&ledger[0].version!==originalVersion)throw Error('QA_PUBLICATION_LEDGER_CHANGED');
 const state=(await query(stateQuery))[0]?.reviewed_release_state;
 const coverage=(await query(coverageQuery))[0]?.missing_publication_snapshots;
 if(!countIs(coverage,0))throw Error('QA_PUBLICATION_COVERAGE_READBACK_FAILED');
 // Barber pricing is production-specific; QA checks publication protection only.
 validateReviewedSchema(state&&{...state,barber_discrepancy:0},coverage);
 return {status:'verified',project:qaProject,migrationName,applied,version:ledger[0].version};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{console.log(JSON.stringify(await verifyReviewedPublicationQA()));}
 catch(error){console.error(error?.message?.startsWith('QA_')?error.message:'QA_PUBLICATION_VERIFICATION_FAILED');process.exitCode=1;}
}
