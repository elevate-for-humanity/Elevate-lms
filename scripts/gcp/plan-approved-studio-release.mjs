import {execFileSync} from 'node:child_process';
import {appendFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const project='elegant-racer-299721',service='elevate-studio-browser',region='us-central1';
const image='us-central1-docker.pkg.dev/'+project+'/elevate/studio-browser';
const shaPattern=/^[a-f0-9]{40}$/;
const revisionPattern=/^elevate-studio-browser-[a-z0-9-]+$/;
const publicUrl='https://browser.elevateforhumanity.org/health';
// These are the Docker build inputs. Changes to release orchestration and its
// verification still pass exact-main CI, but do not replace a live browser.
export const STUDIO_IMAGE_INPUTS=Object.freeze([
 '.dockerignore','Dockerfile.studio-browser','services/studio-browser',
]);
// The deployment specification also controls persistent mounts, environment,
// service identity and probes. A change there requires protected runtime
// reconciliation even when the image inputs are unchanged.
export const STUDIO_RUNTIME_INPUTS=Object.freeze([
 ...STUDIO_IMAGE_INPUTS,'scripts/gcp/repair-studio-browser-cloud-run.mjs',
]);
const command=(program,args)=>execFileSync(program,args,{
 encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000,
}).trim();
const defaultAdmission=async env=>{
 const {requireApprovedStudioRelease}=await import('./require-approved-studio-release.mjs');
 return requireApprovedStudioRelease(env);
};

export function readServingBrowser(run=command){
 const read=(resource,name)=>{
  try{return JSON.parse(run('gcloud',['run',...resource,name,
   '--region='+region,'--project='+project,'--format=json']));}
  catch{throw Error('STUDIO_ACTIVE_REVISION_UNVERIFIED');}
 };
 const resource=read(['services','describe'],service);
 const active=resource.status?.traffic?.filter(row=>Number(row.percent)>0);
 if(resource.metadata?.name!==service||active?.length!==1||Number(active[0].percent)!==100||
    !revisionPattern.test(active[0].revisionName||''))throw Error('STUDIO_ACTIVE_REVISION_UNVERIFIED');
 let url;
 try{url=new URL(resource.status.url);}catch{throw Error('STUDIO_CANONICAL_ENDPOINT_UNVERIFIED');}
 if(url.protocol!=='https:'||url.username||url.password||url.port||url.pathname!=='/'||url.search||url.hash||
    !/^elevate-studio-browser-[a-z0-9-]+(?:\.[a-z0-9-]+)*\.run\.app$/.test(url.hostname)||
    url.hostname.includes('---'))throw Error('STUDIO_CANONICAL_ENDPOINT_UNVERIFIED');
 const revision=read(['revisions','describe'],active[0].revisionName);
 const containers=revision.spec?.containers;
 if(revision.metadata?.name!==active[0].revisionName||
    revision.metadata?.labels?.['serving.knative.dev/service']!==service||
    !Array.isArray(containers)||containers.length!==1||
    !revision.status?.conditions?.some(row=>row.type==='Ready'&&row.status==='True'))
  throw Error('STUDIO_ACTIVE_SOURCE_UNVERIFIED');
 const source=containers[0].env?.filter(row=>row.name==='GIT_SHA');
 if(source?.length!==1||!shaPattern.test(source[0].value||''))throw Error('STUDIO_ACTIVE_SOURCE_UNVERIFIED');
 const digest=typeof containers[0].image==='string'&&containers[0].image.startsWith(image+'@')
  ? containers[0].image.slice(image.length+1):'';
 if(!/^sha256:[a-f0-9]{64}$/.test(digest))throw Error('STUDIO_ACTIVE_IMAGE_UNVERIFIED');
 return {url:url.origin,revision:revision.metadata.name,sha:source[0].value,digest};
}

async function inspectHealth(url,{request,expectedSha}={}){
 let response;
 try{response=await request(url,{method:'GET',redirect:'error',cache:'no-store',
  headers:{Accept:'application/json'},signal:AbortSignal.timeout(15000)});}
 catch{return {ready:false,status:0,reason:'UNREACHABLE'};}
 const status=Number.isInteger(response.status)&&response.status>=100&&response.status<=599?response.status:0;
 const fail=reason=>({ready:false,status,reason});
 if(status!==200)return fail(status?'HTTP_'+status:'HTTP_STATUS_UNVERIFIED');
 if(response.headers?.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')
  return fail('INVALID_CONTENT_TYPE');
 let body;
 try{body=await response.json();}catch{return fail('INVALID_JSON');}
 if(body?.service!=='studio-browser')return fail('SERVICE_MISMATCH');
 if(expectedSha&&body.commit!==expectedSha)return fail('COMMIT_MISMATCH');
 if(body.ready!==true)return fail('NOT_READY');
 if(body.providerAuthStorage?.persistent!==true)return fail('PERSISTENCE_UNVERIFIED');
 // The public hostname can still use the older VM schema. The canonical
 // Cloud Run runtime must prove all currently supported recovery stores.
 if(expectedSha&&(
  body.providerAuthStorage.ready!==true||
  body.workspaceRecovery?.ready!==true||body.workspaceRecovery?.persistent!==true||
  body.workspaceRecovery?.storage?.ready!==true||body.workspaceRecovery?.storage?.persistent!==true||
  Boolean(body.workspaceRecovery?.lastSaveError)||
  body.browserWorkspaceRecovery?.ready!==true||body.browserWorkspaceRecovery?.persistent!==true||
  body.terminalRecovery?.ready!==true||body.terminalRecovery?.persistent!==true))
  return fail('PERSISTENCE_UNVERIFIED');
 return {ready:true,status,reason:'READY'};
}

export async function planApprovedStudioRelease({env=process.env,run=command,request=fetch,
 admit=defaultAdmission,writeOutput=appendFileSync}={}){
 const first=await admit(env);
 const approved=env.REQUESTED_SHA;
 if(!shaPattern.test(approved||'')||first?.approvedSha!==approved)throw Error('STUDIO_APPROVED_SOURCE_REQUIRED');
 if(typeof env.GITHUB_OUTPUT!=='string'||!env.GITHUB_OUTPUT||env.GITHUB_OUTPUT.includes('\0'))
  throw Error('STUDIO_PLAN_OUTPUT_REQUIRED');
 const serving=readServingBrowser(run);
 const requireAncestry=()=>{
  try{run('git',['merge-base','--is-ancestor',serving.sha,approved]);}
  catch{throw Error('STUDIO_SOURCE_ANCESTRY_UNVERIFIED');}
 };
 requireAncestry();
 const sourceRequired=Boolean(run('git',['diff','--name-only','--no-renames',serving.sha,approved,'--',...STUDIO_RUNTIME_INPUTS]).trim());
 const [canonical,publicBrowser]=await Promise.all([
  inspectHealth(serving.url+'/health',{request,expectedSha:serving.sha}),
  inspectHealth(publicUrl,{request}),
 ]);
 // Another approved release may have changed serving traffic while health was
 // read. Never emit a decision based on a different revision or canonical URL.
 if(JSON.stringify(readServingBrowser(run))!==JSON.stringify(serving))throw Error('STUDIO_ACTIVE_REVISION_CHANGED');
 requireAncestry();
 const final=await admit(env);
 if(final?.approvedSha!==approved||env.REQUESTED_SHA!==approved)throw Error('STUDIO_APPROVED_SOURCE_CHANGED');
 const result={required:sourceRequired||!canonical.ready,sourceRequired,
  canonicalBrowserReady:canonical.ready,canonicalBrowserStatus:canonical.status,canonicalBrowserReason:canonical.reason,
  publicRouteRequired:!publicBrowser.ready,publicBrowserReady:publicBrowser.ready,
  publicBrowserStatus:publicBrowser.status,publicBrowserReason:publicBrowser.reason,
  sourceCompatible:!sourceRequired&&canonical.ready,approvedSha:approved,
  servingSha:serving.sha,servingRevision:serving.revision,servingImageDigest:serving.digest};
 const outputs={required:result.required,approved_sha:approved,public_route_required:result.publicRouteRequired,
  canonical_browser_ready:canonical.ready,canonical_browser_status:canonical.status,canonical_browser_reason:canonical.reason,
  public_browser_ready:publicBrowser.ready,public_browser_status:publicBrowser.status,public_browser_reason:publicBrowser.reason};
 writeOutput(env.GITHUB_OUTPUT,Object.entries(outputs).map(([key,value])=>key+'='+value+'\n').join(''));
 return result;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 planApprovedStudioRelease().then(result=>console.log(JSON.stringify(result))).catch(error=>{
  console.error(/^(?:STUDIO|LMS|RELEASE)_[A-Z0-9_]+$/.test(error?.message||'')
   ? error.message:'STUDIO_RELEASE_PLAN_FAILED');process.exitCode=1;
 });
}
