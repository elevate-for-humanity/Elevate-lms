import {readOriginalJobInventory} from './verified-service-release.mjs';
import {readApprovedReleaseClaim} from './claim-approved-release.mjs';
import { createHash } from 'node:crypto';
import { reviewedMigrations } from '../supabase/reviewed-stabilization-migrations.mjs';
import { pathToFileURL } from 'node:url';
const repository='elevate-for-humanity/Elevate-lms';
/** Read the successful exact-source schema job, not overall controller success:
 * the controller is still running when it dispatches dependent web releases. */
export async function requireReviewedSchemaRelease({sha,token,request=fetch,expectedControllerId}={}) {
  if (expectedControllerId!==undefined&&(!Number.isSafeInteger(expectedControllerId)||expectedControllerId<1))throw Error('SCHEMA_RELEASE_CONTROLLER_ID_INVALID');
  if (!/^[a-f0-9]{40}$/.test(sha||'') || !token?.trim()) throw Error('SCHEMA_RELEASE_IDENTITY_REQUIRED');
  async function api(path, allowMissing = false) {
    const response=await request(`https://api.github.com/repos/${repository}/${path}`,{
      method:'GET',headers:{Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},
      redirect:'error',signal:AbortSignal.timeout(15000),
    });
    if(response.status===404&&allowMissing)return null;
    if(!response.ok)throw Error('SCHEMA_RELEASE_HTTP_'+response.status);
    return response.json();
  }
  // A verified older source without this feature remains usable for rollback
  // and resource-only recovery. Authentication errors are never treated as absence.
  const source = await api('commits/'+sha);
  if(source.sha!==sha)throw Error('SCHEMA_RELEASE_SOURCE_MISMATCH');
  const feature = await api('contents/lib/tenant/published-website-snapshot.ts?ref='+sha,true);
  const migration = reviewedMigrations.find(item=>item.name==='isolate_website_published_snapshots');
  const migrationSource = await api(`contents/supabase/migrations/${migration.version}_${migration.name}.sql?ref=${sha}`,true);
  if(!feature&&!migrationSource)return {verified:true,commit:sha,schemaRequired:false,reason:'source_precedes_published_snapshots'};
  if(feature?.type!=='file'||migrationSource?.type!=='file'||migrationSource.encoding!=='base64'||
    createHash('sha256').update(Buffer.from(migrationSource.content||'','base64')).digest('hex')!==migration.sha256){
    throw Error('SCHEMA_RELEASE_SOURCE_VERSION_MISMATCH');
  }
  // This verification judges the PINNED release only: its exact source,
  // its reviewed migration hash, its claim owner, and its own schema
  // job. It deliberately does NOT re-check current main. A merge
  // landing while a release runs supersedes the NEXT release — the
  // automatic handoff fires one for the new head — it does not
  // invalidate this already-admitted one. The former
  // SCHEMA_RELEASE_MAIN_CHANGED rechecks (removed Dec 25, 2026 on the
  // owner's order) aborted whichever service leg verified next after
  // any mid-release merge; because the Admin leg verifies last, the
  // Admin starved at a stale build through a full day of otherwise
  // healthy releases. Same doctrine as require-marketing-reader.
  const claim = await readApprovedReleaseClaim({sha,token,request});
  const exactController=run=>Number.isSafeInteger(run?.id)&&run.id>0&&run.head_sha===sha&&run.event==='workflow_dispatch'&&run.head_branch==='main'&&
    run.path==='.github/workflows/release-approved-google-web.yml'&&run.head_repository?.full_name===repository;
  // The claim branch judges a different identity than the historical
  // inventory below. The claim tag's object IS the pinned commit and its
  // message names the owning run (witness-verified inside
  // readApprovedReleaseClaim), so the tag itself binds run -> sha. The
  // owning run is dispatched at the main tip while pinning an admitted
  // build behind it (the Dec 27 admission rule; the claim step's own env
  // gate accepts RELEASE_PINNED_SHA !== GITHUB_SHA), so the owner's
  // head_sha is the dispatch tip, not the pin. Requiring head_sha===sha
  // here rejected every pinned-behind-tip release
  // (SCHEMA_RELEASE_CONTROLLER_IDENTITY_MISMATCH on controller
  // 52452177903, pin 0cddd9d8aa, head 3e097220a2). The remaining
  // conjuncts still pin the run's kind, branch, workflow, and repository,
  // and the fetched run must be the claim's named owner.
  const claimOwnedController=run=>Number.isSafeInteger(run?.id)&&run.id>0&&run.event==='workflow_dispatch'&&run.head_branch==='main'&&
    run.path==='.github/workflows/release-approved-google-web.yml'&&run.head_repository?.full_name===repository;
  let run;
  if(claim){
    if(expectedControllerId!==undefined&&claim.runId!==expectedControllerId)throw Error('SCHEMA_RELEASE_CONTROLLER_NOT_OWNER');
    // The immutable owner is authoritative even when an inventory page does not list it.
    run=await api('actions/runs/'+claim.runId,true);
    if(run&&(!claimOwnedController(run)||run.id!==claim.runId))throw Error('SCHEMA_RELEASE_CONTROLLER_IDENTITY_MISMATCH');
  }else{
    if(expectedControllerId!==undefined)throw Error('SCHEMA_RELEASE_RECEIPT_PENDING');
    const markerSource=await api('contents/scripts/gcp/claim-approved-release.mjs?ref='+sha,true);
    if(markerSource)throw Error('SCHEMA_RELEASE_RECEIPT_PENDING');
    // Only verified pre-marker source may use the historical controller receipt.
    const body=await api(`actions/workflows/release-approved-google-web.yml/runs?head_sha=${sha}&event=workflow_dispatch&per_page=30`);
    if(!Array.isArray(body.workflow_runs))throw Error('SCHEMA_RELEASE_INVENTORY_UNAVAILABLE');
    const runs=body.workflow_runs.filter(exactController);
    if(runs.length>1)throw Error('SCHEMA_RELEASE_CONTROLLER_AMBIGUOUS');
    run=runs[0];
  }
  if(!run)throw Error('SCHEMA_RELEASE_RECEIPT_PENDING');
  // Failed-job reruns retain successful prerequisites from earlier attempts.
  // Read all executions in this exact controller run, then judge the newest
  // execution of the exact schema job; never fall back past a newer failure.
  let jobs;
  try { jobs=await readOriginalJobInventory({api,runId:run.id}); }
  catch(error){if(error.message==='WEB_RECEIPT_JOBS_INCOMPLETE')throw Error('SCHEMA_RELEASE_JOB_INVENTORY_INCOMPLETE');throw error;}
  const executions=jobs.jobs.filter(job=>job.name==='schema / supabase-migrations');
  if(executions.some(job=>!Number.isSafeInteger(job.id)||job.id<1||
    (job.run_id!==undefined&&job.run_id!==run.id)||
    (job.run_attempt!==undefined&&(!Number.isSafeInteger(job.run_attempt)||job.run_attempt<1||job.run_attempt>(run.run_attempt||1)))))throw Error('SCHEMA_RELEASE_JOB_IDENTITY_REQUIRED');
  if(new Set(executions.map(job=>job.run_attempt??1)).size!==executions.length)throw Error('SCHEMA_RELEASE_JOB_IDENTITY_AMBIGUOUS');
  const schema=executions.sort((a,b)=>(b.run_attempt??1)-(a.run_attempt??1))[0];
  if(schema?.status==='completed'&&schema.conclusion!=='success')throw Error('SCHEMA_RELEASE_REQUIRED_JOB_FAILED');
  if(schema?.status!=='completed')throw Error('SCHEMA_RELEASE_RECEIPT_PENDING');
  return {verified:true,commit:sha,controllerRunId:run.id,schemaJobId:schema.id};
}
export async function waitForReviewedSchemaRelease(options, {attempts=40,intervalMs=15000,pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}) {
  for(let attempt=1;attempt<=attempts;attempt++){
    try{return await requireReviewedSchemaRelease(options);}
    catch(error){
      if(error.message!=='SCHEMA_RELEASE_RECEIPT_PENDING')throw error;
      if(attempt===attempts)throw Error('SCHEMA_RELEASE_RECEIPT_TIMEOUT');
      await pause(intervalMs);
    }
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  waitForReviewedSchemaRelease({sha:process.env.IMAGE_SHA||process.env.RELEASE_PINNED_SHA||process.env.GITHUB_SHA,token:process.env.GH_TOKEN})
    .then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.message);process.exitCode=1;});
}
