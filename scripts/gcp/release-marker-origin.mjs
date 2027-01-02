import { createHash } from 'node:crypto';

const ownerRepo='elevate-for-humanity/Elevate-lms';
const ownerRepoId=1096408995;
const controllerPath='.github/workflows/release-approved-google-web.yml';
const claimStep='Claim exactly one release controller run for this commit';
const artifactStep='Publish exact release marker witness';
const confirmationStep='Confirm exact uploaded release marker witness';
const shaPattern=/^[a-f0-9]{40}$/;
const digestPattern=/^sha256:[a-f0-9]{64}$/;
const validNumber=n=>Number.isSafeInteger(n)&&n>0&&n<1e15;

// The immutable artifact name is the provider's assertion of this exact tuple.
// The archive is not downloaded or trusted as executable/structured content.
export function releaseMarkerWitness({sha,scope,tagObjectSha,runId,creationAttempt}) {
 if(!shaPattern.test(sha??'')||scope!=='root'||!shaPattern.test(tagObjectSha??'')||
    !validNumber(runId)||!validNumber(creationAttempt))throw Error('RELEASE_MARKER_WITNESS_IDENTITY_REQUIRED');
 const subject=JSON.stringify(['efh-release-marker-origin:v1',ownerRepoId,controllerPath,
  sha,scope,tagObjectSha,runId,creationAttempt]);
 const digest=createHash('sha256').update(subject,'utf8').digest('hex');
 return {subject,digest,bytes:Buffer.byteLength(subject,'utf8'),name:`efh-marker-origin-v1-${creationAttempt}-${digest}`};
}

export async function verifyReleaseMarkerWitness({sha,scope,tagObjectSha,runId,creationAttempt,token,
 request=fetch,now=Date.now()}){
 if(!token?.trim())throw Error('RELEASE_MARKER_WITNESS_IDENTITY_REQUIRED');
 const witness=releaseMarkerWitness({sha,scope,tagObjectSha,runId,creationAttempt});
 async function api(route){
  const response=await request('https://api.github.com/repos/'+ownerRepo+'/'+route,{
   headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},
   method:'GET',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000),
  });
  if(!response.ok)throw Error('RELEASE_MARKER_WITNESS_PROVIDER_READ_FAILED');
  return response.json();
 }
 const run=await api('actions/runs/'+runId);
 if(run.id!==runId||!validNumber(run.run_attempt)||run.run_attempt<creationAttempt||
   run.repository?.id!==ownerRepoId||run.repository?.full_name!==ownerRepo||
   run.head_repository?.id!==ownerRepoId||run.head_repository?.full_name!==ownerRepo||
   run.path?.split('@')[0]!==controllerPath||run.head_branch!=='main'||
   !shaPattern.test(run.head_sha??'')||run.event!=='workflow_dispatch')
  throw Error('RELEASE_MARKER_WITNESS_RUN_MISMATCH');
 // Release window (owner ruling, Dec 27, 2026): the creating run's
 // head is the main tip at dispatch, which is the pinned commit only
 // when nothing landed in between — so head equality cannot be the
 // trust check (it rejected the genuine claim of controller
 // 52391413529, pin f35f0ffc, head fa36a119, and with it the duplicate
 // controller 52391414420's admission). The binding that matters is
 // ancestry: the run must have been dispatched from a main tip that
 // contains the pinned commit. The job and artifact checks below then
 // require their head to equal the RUN's head — the internal
 // consistency GitHub itself guarantees — rather than the pin.
 if(run.head_sha!==sha){
  const cmp=await api(`compare/${sha}...${run.head_sha}`);
  if(cmp.status!=='ahead'&&cmp.status!=='identical')throw Error('RELEASE_MARKER_WITNESS_RUN_MISMATCH');
 }
 const jobs=await api(`actions/runs/${runId}/attempts/${creationAttempt}/jobs?per_page=100`);
 if(!Array.isArray(jobs.jobs)||jobs.total_count!==jobs.jobs.length||jobs.jobs.length>=100)
  throw Error('RELEASE_MARKER_WITNESS_JOB_INVENTORY_INVALID');
 const named=jobs.jobs.filter(job=>job.name==='schema-admission');
 const job=named[0];
 if(named.length!==1||!validNumber(job.id)||job.run_id!==runId||job.run_attempt!==creationAttempt||
    job.head_sha!==run.head_sha||job.status!=='completed'||job.conclusion!=='success'||!Array.isArray(job.steps))
  throw Error('RELEASE_MARKER_WITNESS_JOB_UNVERIFIED');
 const claim=job.steps.filter(step=>step.name===claimStep), upload=job.steps.filter(step=>step.name===artifactStep),
  confirmed=job.steps.filter(step=>step.name===confirmationStep);
 if(claim.length!==1||upload.length!==1||confirmed.length!==1||claim[0].status!=='completed'||claim[0].conclusion!=='success'||
    upload[0].status!=='completed'||upload[0].conclusion!=='success'||
    confirmed[0].status!=='completed'||confirmed[0].conclusion!=='success'||
    !validNumber(claim[0].number)||!validNumber(upload[0].number)||!validNumber(confirmed[0].number)||
    claim[0].number>=upload[0].number||upload[0].number>=confirmed[0].number)
  throw Error('RELEASE_MARKER_WITNESS_STEPS_UNVERIFIED');
 const inventory=await api(`actions/runs/${runId}/artifacts?name=${encodeURIComponent(witness.name)}&per_page=2`);
 if(!Array.isArray(inventory.artifacts)||inventory.total_count!==1||inventory.artifacts.length!==1)
  throw Error('RELEASE_MARKER_WITNESS_MISSING_OR_AMBIGUOUS');
 const listed=inventory.artifacts[0];
 if(!validNumber(listed.id)||listed.name!==witness.name)throw Error('RELEASE_MARKER_WITNESS_ARTIFACT_MISMATCH');
 const artifact=await api('actions/artifacts/'+listed.id);
 const created=Date.parse(artifact.created_at),expires=Date.parse(artifact.expires_at);
 const afterClaim=Date.parse(claim[0].completed_at), uploadStart=Date.parse(upload[0].started_at),
  uploadEnd=Date.parse(upload[0].completed_at);
 if(artifact.id!==listed.id||artifact.name!==witness.name||artifact.expired!==false||
    !Number.isFinite(expires)||expires<=now||!Number.isFinite(created)||created>now+1000||
    ![afterClaim,uploadStart,uploadEnd].every(Number.isFinite)||
    created<afterClaim-1000||created<uploadStart-1000||created>uploadEnd+1000||
    !digestPattern.test(artifact.digest??'')||artifact.digest!==listed.digest||
    artifact.digest!=='sha256:'+witness.digest||artifact.size_in_bytes!==witness.bytes||
    artifact.workflow_run?.id!==runId||artifact.workflow_run?.repository_id!==ownerRepoId||
    artifact.workflow_run?.head_repository_id!==ownerRepoId||artifact.workflow_run?.head_branch!=='main'||
    artifact.workflow_run?.head_sha!==run.head_sha)
  throw Error('RELEASE_MARKER_WITNESS_ARTIFACT_MISMATCH');
 return {creationAttempt,witnessDigest:witness.digest,artifactId:artifact.id,providerDigest:artifact.digest};
}
