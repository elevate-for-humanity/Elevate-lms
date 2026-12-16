import {execFileSync} from 'node:child_process';
import {appendFileSync} from 'node:fs';
import {requireApprovedStudioRelease} from './require-approved-studio-release.mjs';

const project='elegant-racer-299721', service='elevate-studio-browser', region='us-central1';
const paths=['.dockerignore','Dockerfile.studio-browser','services/studio-browser',
 '.github/workflows/repair-google-studio-browser.yml','scripts/gcp/repair-studio-browser-cloud-run.mjs',
 ':(glob)scripts/gcp/verify-studio-workspace-preservation*.mjs',
 'scripts/gcp/preflight-studio-browser-permissions.mjs','scripts/test-studio-browser-cutover.mjs',
 ':(glob)scripts/gcp/verify-studio-connected-runtime*','scripts/gcp/require-approved-studio-release.mjs',
 'scripts/gcp/plan-approved-studio-release.mjs'];
const call=(program,args)=>execFileSync(program,args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000}).trim();
await requireApprovedStudioRelease(process.env);
const read=(resource,args)=>JSON.parse(call('gcloud',['run',...resource,...args,'--region='+region,'--project='+project,'--format=json']));
const active=read(['services','describe'],[service]).status?.traffic?.filter(t=>Number(t.percent)>0);
if(active?.length!==1||Number(active[0].percent)!==100||!/^elevate-studio-browser-[a-z0-9-]+$/.test(active[0].revisionName||'')) {
 throw Error('STUDIO_ACTIVE_REVISION_UNVERIFIED');
}
const rev=read(['revisions','describe'],[active[0].revisionName]);
const sha=rev.spec?.containers?.[0]?.env?.filter(e=>e.name==='GIT_SHA');
if(sha?.length!==1||!(/^[a-f0-9]{40}$/.test(sha[0].value||''))||
 !rev.status?.conditions?.some(c=>c.type==='Ready'&&c.status==='True'))throw Error('STUDIO_ACTIVE_SOURCE_UNVERIFIED');
const last=sha[0].value, approved=process.env.REQUESTED_SHA;
call('git',['merge-base','--is-ancestor',last,approved]);
const sourceRequired=Boolean(call('git',['diff','--name-only','--no-renames',last,approved,'--',...paths]));
// Dead public subdomain must not skip because sources are unchanged: Cloud Run
// can be Ready while browser.elevateforhumanity.org returns 403/503 at its edge.
let publicBrowserStatus=0,publicBrowserReady=false;
try{
 const response=await fetch('https://browser.elevateforhumanity.org/health',{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
 publicBrowserStatus=response.status;
 const body=await response.json().catch(()=>null);
 publicBrowserReady=response.ok&&body?.ready===true;
}catch{publicBrowserReady=false;}
const required=sourceRequired||!publicBrowserReady;
await requireApprovedStudioRelease(process.env);
appendFileSync(process.env.GITHUB_OUTPUT,`required=${required}\napproved_sha=${approved}\n`);
console.log(JSON.stringify({required,sourceRequired,publicBrowserReady,publicBrowserStatus,approvedSha:approved,servingSha:last}));
