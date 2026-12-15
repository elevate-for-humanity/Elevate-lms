import {createRemoteJWKSet,jwtVerify} from 'jose';

// Accept only short-lived, GitHub-signed identities from the two explicitly
// authorized PARIS workflows on main. No user-managed shared secret.
const ISSUER='https://token.actions.githubusercontent.com';
const AUDIENCE='elevate-paris-code-repair';
const JWKS=createRemoteJWKSet(new URL(ISSUER+'/.well-known/jwks'));
const WORKFLOWS=new Set([
 '.github/workflows/paris-code-repair.yml',
 '.github/workflows/paris-protected-merge.yml',
 '.github/workflows/verify-paris-production-authorization.yml',
]);
async function readParisWorkflowIdentity(header:string|null, allowedWorkflows:Set<string>){
 const token=/^Bearer (\S+)$/.exec(header||'')?.[1];
 if(!token)return null;
 try{
  const {payload}=await jwtVerify(token,JWKS,{issuer:ISSUER,audience:AUDIENCE,algorithms:['RS256'],clockTolerance:5});
  if(payload.repository!=='elevate-for-humanity/Elevate-lms'||payload.ref!=='refs/heads/main')return null;
  const workflowRef=String(payload.job_workflow_ref||payload.workflow_ref||'');
  const path=workflowRef.match(/^elevate-for-humanity\/Elevate-lms\/(\.github\/workflows\/[^@]+)@refs\/heads\/main$/)?.[1];
  return path&&allowedWorkflows.has(path)?payload:null;
 }catch{return null;}
}

/** Repair dispatch authority remains limited to the original PARIS workflows. */
export async function authorizeParisWorkflow(header:string|null):Promise<boolean> {
 return Boolean(await readParisWorkflowIdentity(header,WORKFLOWS));
}

/** Admission and worker ownership come from signed claims, never request
 * fields. Other PARIS diagnostic/merge workflows cannot start a repair. */
export async function readParisRepairWorkflow(header:string|null){
 const path='.github/workflows/paris-code-repair.yml';
 const claims=await readParisWorkflowIdentity(header,new Set([path]));
 const workflowRef=`elevate-for-humanity/Elevate-lms/${path}@refs/heads/main`;
 if(!claims||claims.workflow_ref!==workflowRef||
   (claims.job_workflow_ref!==undefined&&claims.job_workflow_ref!==workflowRef)||
   !['schedule','push','workflow_run','workflow_dispatch'].includes(String(claims.event_name)))return null;
 const exactPositive=(v:unknown)=>/^[1-9]\d{0,14}$/.test(String(v??''))&&Number.isSafeInteger(Number(v))?Number(v):null;
 const runId=exactPositive(claims.run_id),runAttempt=exactPositive(claims.run_attempt);
 const sha=typeof claims.sha==='string'&&/^[a-f0-9]{40}$/.test(claims.sha)?claims.sha:null;
 return runId&&runAttempt&&sha?{runId,runAttempt,sha,event:String(claims.event_name)}:null;
}

/** Deployment may ONLY inspect App credentials on a zero-traffic candidate. */
export async function authorizeParisDeploymentAppDiagnostic(header:string|null):Promise<boolean> {
 return Boolean(await readParisWorkflowIdentity(header,new Set(['.github/workflows/deploy-admin.yml'])));
}

/** A PARIS token for any other workflow/run is not a merge callback owner. */
export async function readParisProtectedMergeWorkflow(header:string|null){
 const path='.github/workflows/paris-protected-merge.yml';
 const claims=await readParisWorkflowIdentity(header,new Set([path]));
 const workflowRef=`elevate-for-humanity/Elevate-lms/${path}@refs/heads/main`;
 if(!claims||claims.event_name!=='workflow_dispatch'||claims.workflow_ref!==workflowRef||
   (claims.job_workflow_ref!==undefined&&claims.job_workflow_ref!==workflowRef))return null;
 const exactPositive=(v:unknown)=>/^[1-9]\d{0,14}$/.test(String(v??''))&&Number.isSafeInteger(Number(v))?Number(v):null;
 const runId=exactPositive(claims.run_id),runAttempt=exactPositive(claims.run_attempt);
 return runId&&runAttempt?{runId,runAttempt}:null;
}
