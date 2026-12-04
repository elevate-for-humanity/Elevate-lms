import {appendFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {verifyReleaseMarkerRules} from './verify-release-marker-rules.mjs';
import {requireExactLmsCI} from './require-exact-lms-ci.mjs';

const repo='elevate-for-humanity/Elevate-lms';
const workflow='release-approved-google-web.yml';
const scopes=new Set(['root','admin-intent','marketing-intent','lms-intent','store-intent','admin-child','marketing-child','lms-child','store-child']);
const tagName=(sha,scope)=>'efh-approved-release-claim-'+(scope==='root'?'':scope+'-')+sha;
const isSha=sha=>/^[a-f0-9]{40}$/.test(sha||'');
const validId=id=>/^[1-9]\d{0,14}$/.test(String(id??''));
const claimMessage=id=>'elevate-approved-release:v1:'+id;
const ownerPattern=/^elevate-approved-release:v1:([1-9]\d{0,14})\n?$/;
const headers=token=>({Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json'});
async function requestGit(path,{token,request,method='GET',body}){
 return request('https://api.github.com/repos/'+repo+'/'+path,{
  method,headers:headers(token),redirect:'error',signal:AbortSignal.timeout(15000),
  ...(body ? {body:JSON.stringify(body)} : {}),
 });
}

export async function readApprovedReleaseClaim({sha,token,scope='root',request=fetch}){
 if(!isSha(sha)||!token?.trim()||!scopes.has(scope))throw Error('RELEASE_CLAIM_IDENTITY_REQUIRED');
 const tag=tagName(sha,scope);
 const r=await requestGit('git/ref/tags/'+tag,{token,request});
 if(r.status===404)return null;
 if(!r.ok)throw Error('RELEASE_CLAIM_REFERENCE_READ_FAILED');
 const ref=await r.json();
 if(ref.ref!=='refs/tags/'+tag||ref.object?.type!=='tag'||!isSha(ref.object?.sha))throw Error('RELEASE_CLAIM_REFERENCE_INVALID');
 const annotated=await requestGit('git/tags/'+ref.object.sha,{token,request});
 if(!annotated.ok)throw Error('RELEASE_CLAIM_TAG_READ_FAILED');
 const body=await annotated.json(), match=body.message?.match(ownerPattern);
 if(!match||body.sha!==ref.object.sha||body.tag!==tag||body.object?.sha!==sha||body.object?.type!=='commit')throw Error('RELEASE_CLAIM_TAG_INVALID');
 return {sha,runId:Number(match[1]),ref:ref.ref};
}

export async function claimApprovedRelease(env,{request=fetch,verifyCI=requireExactLmsCI,verifyRules=verifyReleaseMarkerRules}={}){
 const sha=env.REQUESTED_SHA, token=env.GH_TOKEN, runId=env.GITHUB_RUN_ID;
 if(env.GITHUB_REPOSITORY!==repo||env.GITHUB_REF!=='refs/heads/main'||env.GITHUB_EVENT_NAME!=='workflow_dispatch'||
    env.GITHUB_WORKFLOW_REF!==`${repo}/.github/workflows/${workflow}@refs/heads/main`||env.GOOGLE_RELEASE_HOLD!=='false'||
    !isSha(sha)||env.GITHUB_SHA!==sha||!validId(runId)||!token?.trim())throw Error('RELEASE_CLAIM_IDENTITY_REQUIRED');
 // No marker can be created by a stale or wrong-input run.
 await verifyCI(env,{request,attempts:1});
 await verifyRules({token,request});
 return reserveExactRelease({sha,token,runId,request},{verify:()=>verifyCI(env,{request,attempts:1})});
}

export async function reserveExactRelease({sha,token,runId,scope='root',request=fetch},{verify=async()=>{}}={}){
 if(!validId(runId))throw Error('RELEASE_CLAIM_IDENTITY_REQUIRED');
 const options={sha,token,scope,request};
 const existing=await readApprovedReleaseClaim(options);
 if(existing)return {...existing,owner:existing.runId===Number(runId),createdThisCall:false};
 const tag=tagName(sha,scope);
 const created=await requestGit('git/tags',{token,request,method:'POST',body:{
  tag,message:claimMessage(runId),object:sha,type:'commit',
  tagger:{name:'Elevate release controller',email:'release-controller@users.noreply.github.com',date:'2026-01-01T00:00:00Z'},
 }});
 if(created.status!==201)throw Error('RELEASE_CLAIM_TAG_NOT_CREATED');
 const object=(await created.json()).sha;
 if(!isSha(object))throw Error('RELEASE_CLAIM_TAG_INVALID');
 await verify();
 let createdThisCall=false;
 try{
  const committed=await requestGit('git/refs',{token,request,method:'POST',body:{ref:'refs/tags/'+tag,sha:object}});
  createdThisCall=committed.status===201;
 }catch{
  // Uncertain provider outcome; only the independent read can name the owner.
 }
 const verified=await readApprovedReleaseClaim(options);
 if(!verified)throw Error('RELEASE_CLAIM_UNCERTAIN');
 const owner=verified.runId===Number(runId);
 return {...verified,owner,createdThisCall:createdThisCall&&owner};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const result=await claimApprovedRelease(process.env);
  appendFileSync(process.env.GITHUB_OUTPUT,`owner=${result.owner}\nowner_run_id=${result.runId}\n`);
  console.log(JSON.stringify(result));
 }catch(error){console.error(error.message);process.exitCode=1;}
}
