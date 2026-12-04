// GitHub workflow conclusion alone does not prove a service reached production.
// Validation-only jobs can succeed while all deployment stages were skipped.
const requiredReleaseJobs = Object.freeze({
  'deploy-admin.yml': ['Deploy and verify Admin on Google', 'acceptance'],
  // GitHub prefixes the called workflow's matrix job with the caller job ID.
  'deploy-google-lms-trigger.yml': ['deploy / deploy (lms)', 'acceptance'],
  'deploy-google-marketing-trigger.yml': ['Deploy and verify Marketing on Google', 'acceptance'],
  'deploy-google-store-runtime.yml': ['Deploy and verify Store on Google', 'acceptance'],
});

export async function completedServiceReleaseVerified(run, workflow, api) {
  const required = requiredReleaseJobs[workflow];
  if (!required || run?.status !== 'completed' || run.conclusion !== 'success' ||
      !Number.isSafeInteger(run.id) || run.id < 1) return false;
  const response = await api(`actions/runs/${run.id}/jobs?per_page=100`);
  const jobs = response?.jobs;
  // A partial page cannot establish that the deployment and acceptance
  // stages both completed. Fail closed rather than infer success.
  if (!Array.isArray(jobs) || (Number.isFinite(response.total_count) && response.total_count > jobs.length)) return false;
  return required.every(name => jobs.some(job =>
    job.name === name && job.status === 'completed' && job.conclusion === 'success',
  ));
}

export const ownedWebComponents=Object.freeze({
  'deploy-admin.yml':'admin','deploy-google-lms-trigger.yml':'lms',
  'deploy-google-marketing-trigger.yml':'marketing','deploy-google-store-runtime.yml':'store',
});
const buildJobs=Object.freeze({
  admin:'Build and upload Admin image', lms:'build / image',
  marketing:'Build and upload Marketing image',store:'Build and upload Store image',
});
const fullPortalJob='Full portal authenticated persistence and responsive design';
export const nativeAcceptanceJobs=Object.freeze({
 admin:[`acceptance / ${fullPortalJob}`,`employer-acceptance / ${fullPortalJob}`,'voicemail-acceptance / verify'],
 lms:[`acceptance / ${fullPortalJob}`,'isolation-acceptance / Authenticated cross-shop isolation (production)'],
 marketing:[`marketing-acceptance / ${fullPortalJob}`,...['desktop-chrome','laptop-chrome','tablet-chrome','iphone-webkit','android-chrome']
   .map(project=>`marketing-acceptance / Public HVAC playback (${project})`)],
 store:[`acceptance / ${fullPortalJob}`,'paypal-acceptance / migrate'],
});
export function latestOriginalNamedJobs(inventory,parentRunId){
  const {jobs,total_count}=inventory??{};
  if(!Array.isArray(jobs)||!Number.isSafeInteger(total_count)||jobs.length!==total_count)throw Error('WEB_RECEIPT_JOBS_INCOMPLETE');
  const selected=new Map();
  for(const job of jobs){
    if(typeof job.name!=='string'||!Number.isSafeInteger(job.id)||job.id<1||
       (job.run_id!==undefined&&job.run_id!==parentRunId)||
       (job.run_attempt!==undefined&&(!Number.isSafeInteger(job.run_attempt)||job.run_attempt<1)))throw Error('WEB_RECEIPT_PROVIDER_RUN_MISMATCH');
    const previous=selected.get(job.name);
    const attempt=job.run_attempt??1;
    if(previous&&attempt===(previous.run_attempt??1))throw Error('WEB_RECEIPT_AMBIGUOUS_JOB');
    if(!previous||attempt>(previous.run_attempt??1))selected.set(job.name,job);
  }
  return selected;
}

export async function readOriginalJobInventory({api,runId,prefix='actions/'}){
 if(!Number.isSafeInteger(runId)||runId<1)throw Error('WEB_RECEIPT_IDENTITY_REQUIRED');
 const jobs=[],ids=new Set();
 let total=null;
 for(let page=1;page<=5;page++){
  const data=await api(`${prefix}runs/${runId}/jobs?filter=all&per_page=100&page=${page}`);
  if(!Array.isArray(data?.jobs)||!Number.isSafeInteger(data.total_count)||data.total_count<0||
     data.total_count>500||(total!==null&&total!==data.total_count))throw Error('WEB_RECEIPT_JOBS_INCOMPLETE');
  total=data.total_count;
  for(const job of data.jobs){
   if(!Number.isSafeInteger(job.id)||ids.has(job.id))throw Error('WEB_RECEIPT_JOBS_INCOMPLETE');
   jobs.push(job);ids.add(job.id);
  }
  if(jobs.length===total)return {jobs,total_count:total};
  if(jobs.length>total||data.jobs.length!==100)throw Error('WEB_RECEIPT_JOBS_INCOMPLETE');
 }
 throw Error('WEB_RECEIPT_JOBS_INCOMPLETE');
}
export const nativeProductionProofJobs=Object.freeze([
 ...['admin','lms','marketing','store'].map(component=>`independent-cutover / Verify exact production ${component}`),
 'independent-cutover / migrated-domains',
]);
export function inspectNativeWebJobs({inventory,workflows,sha,parentRunId}){
  const named=latestOriginalNamedJobs(inventory,parentRunId);
  if(!Number.isSafeInteger(parentRunId)||parentRunId<1||!(/^[a-f0-9]{40}$/.test(sha||'')))throw Error('WEB_RECEIPT_IDENTITY_REQUIRED');
  const components=[];
  let phase='verified';
  for(const workflow of workflows){
    const component=ownedWebComponents[workflow];
    if(!component)throw Error('WEB_RECEIPT_COMPONENT_INVALID');
    const proof=[];
    for(const jobName of ['ownership',buildJobs[component],requiredReleaseJobs[workflow][0],...nativeAcceptanceJobs[component]]){
      const name=jobName.startsWith('marketing-acceptance / ')?jobName:component+' / '+jobName, job=named.get(name);
      if(!job){if(phase==='verified')phase='pending';continue;}
      if(!Number.isSafeInteger(job.id)||job.id<1||(job.run_id!==undefined&&job.run_id!==parentRunId))throw Error('WEB_RECEIPT_PROVIDER_RUN_MISMATCH');
      if(job.status==='completed'&&job.conclusion==='success'){proof.push(job.id);continue;}
      if(job.status==='completed'&&job.conclusion!=='success')phase='failed';
      else if(phase==='verified')phase='pending';
    }
    components.push({component,jobIds:proof});
  }
  const productionJobIds=[];
  for(const name of nativeProductionProofJobs){
    const job=named.get(name);
    if(job?.status==='completed'&&job.conclusion==='success')productionJobIds.push(job.id);
    else if(job?.status==='completed')phase='failed';
    else if(phase==='verified')phase='pending';
  }
  return {state:phase,parentRunId,sha,components,productionJobIds};

}

export function assertNativeWebBuild({inventory,workflow,sha,parentRunId}){
  const component=ownedWebComponents[workflow];
  if(!component||!Number.isSafeInteger(parentRunId)||parentRunId<1||!(/^[a-f0-9]{40}$/.test(sha||'')))throw Error('WEB_RECEIPT_IDENTITY_REQUIRED');
  const name=component+' / '+buildJobs[component], selected=latestOriginalNamedJobs(inventory,parentRunId).get(name);
  if(!selected||selected.status!=='completed'||selected.conclusion!=='success')throw Error('WEB_RECEIPT_TESTED_BUILD_REQUIRED');
  return {sha,parentRunId,component,buildJobId:selected.id};
}
