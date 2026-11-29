import { createHash } from 'node:crypto';
import { reviewedMigrations } from '../supabase/reviewed-stabilization-migrations.mjs';
import { pathToFileURL } from 'node:url';
const repository='elevate-for-humanity/Elevate-lms';
/** Read the successful exact-source schema job, not overall controller success:
 * the controller is still running when it dispatches dependent web releases. */
export async function requireReviewedSchemaRelease({sha,token,request=fetch}={}) {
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
  const current=await api('git/ref/heads/main');
  if(current.object?.sha!==sha)throw Error('SCHEMA_RELEASE_MAIN_CHANGED');
  const body=await api(`actions/workflows/release-approved-google-web.yml/runs?head_sha=${sha}&event=workflow_dispatch&per_page=30`);
  if(!Array.isArray(body.workflow_runs))throw Error('SCHEMA_RELEASE_INVENTORY_UNAVAILABLE');
  const runs=body.workflow_runs.filter(run=>run.head_sha===sha&&run.event==='workflow_dispatch'&&run.head_branch==='main'&&
    run.path==='.github/workflows/release-approved-google-web.yml'&&run.head_repository?.full_name===repository).sort((a,b)=>b.id-a.id);
  if(!runs.length)throw Error('SCHEMA_RELEASE_RECEIPT_PENDING');
  const run=runs[0];
  // Failed-job reruns retain successful prerequisites from earlier attempts.
  // Read all executions in this exact controller run, then judge the newest
  // execution of the exact schema job; never fall back past a newer failure.
  const jobs=await api(`actions/runs/${run.id}/jobs?filter=all&per_page=100`);
  if(!Array.isArray(jobs.jobs)||jobs.jobs.length>=100||
    !Number.isSafeInteger(jobs.total_count)||jobs.total_count<0||jobs.total_count!==jobs.jobs.length) {
    throw Error('SCHEMA_RELEASE_JOB_INVENTORY_INCOMPLETE');
  }
  const executions=jobs.jobs.filter(job=>job.name==='schema / supabase-migrations');
  if(executions.some(job=>!Number.isSafeInteger(job.id)||job.id<1||
    (job.run_id!==undefined&&job.run_id!==run.id)||
    (job.run_attempt!==undefined&&(!Number.isSafeInteger(job.run_attempt)||job.run_attempt<1||job.run_attempt>(run.run_attempt||1)))))throw Error('SCHEMA_RELEASE_JOB_IDENTITY_REQUIRED');
  const schema=executions.sort((a,b)=>(b.run_attempt||1)-(a.run_attempt||1)||b.id-a.id)[0];
  if(schema?.status==='completed'&&schema.conclusion!=='success')throw Error('SCHEMA_RELEASE_REQUIRED_JOB_FAILED');
  if(schema?.status!=='completed')throw Error('SCHEMA_RELEASE_RECEIPT_PENDING');
  const finalHead=await api('git/ref/heads/main');
  if(finalHead.object?.sha!==sha)throw Error('SCHEMA_RELEASE_MAIN_CHANGED');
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
  waitForReviewedSchemaRelease({sha:process.env.IMAGE_SHA||process.env.GITHUB_SHA,token:process.env.GH_TOKEN})
    .then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.message);process.exitCode=1;});
}
