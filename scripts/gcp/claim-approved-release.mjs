import {appendFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {releaseMarkerWitness,verifyReleaseMarkerWitness} from './release-marker-origin.mjs';
import {pathToFileURL} from 'node:url';
import {verifyReleaseMarkerRules} from './verify-release-marker-rules.mjs';

const repo='elevate-for-humanity/Elevate-lms';
const workflow='release-approved-google-web.yml';
const scopes=new Set(['root','admin-intent','marketing-intent','lms-intent','store-intent','admin-child','marketing-child','lms-child','store-child']);
const tagName=(sha,scope)=>'efh-approved-release-claim-'+(scope==='root'?'':scope+'-')+sha;
const isSha=sha=>/^[a-f0-9]{40}$/.test(sha||'');
const validId=id=>/^[1-9]\d{0,14}$/.test(String(id??''));
const claimMessage=(id,attempt)=>'elevate-approved-release:v2:'+id+':'+attempt;
const ownerPattern=/^elevate-approved-release:v(?:1:([1-9]\d{0,14})|2:([1-9]\d{0,14}):([1-9]\d{0,14}))\n?$/;
const headers=token=>({Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json'});
async function requestGit(path,{token,request,method='GET',body}){
 return request('https://api.github.com/repos/'+repo+'/'+path,{
  method,headers:headers(token),redirect:'error',signal:AbortSignal.timeout(15000),
  ...(body ? {body:JSON.stringify(body)} : {}),
 });
}

async function readMarkerPointer({sha,token,scope='root',request=fetch}){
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
 return {sha,scope,tagObjectSha:body.sha,runId:Number(match[1]??match[2]),
  creationAttempt:match[3]?Number(match[3]):null,ref:ref.ref};
}

export async function readApprovedReleaseClaim(options){
 if(options.scope!==undefined&&options.scope!=='root')throw Error('RELEASE_MARKER_WITNESS_IDENTITY_REQUIRED');
 const marker=await readMarkerPointer(options);
 if(!marker)return null;
 if(marker.scope!=='root'||!marker.creationAttempt)throw Error('RELEASE_MARKER_WITNESS_REQUIRED');
 const provenance=await verifyReleaseMarkerWitness({...options,...marker});
 return {...marker,provenance};
}

// Owner order (Elizabeth Greene, Dec 23, 2026): releases no longer require
// exact-commit CI success. verifyCI stays an injectable seam for tests.
const noCIRequired = async () => {};
export async function claimApprovedRelease(env,{request=fetch,verifyCI=noCIRequired,verifyRules=verifyReleaseMarkerRules}={}){
 const sha=env.REQUESTED_SHA, token=env.GH_TOKEN, runId=env.GITHUB_RUN_ID,runAttempt=env.GITHUB_RUN_ATTEMPT;
 if(env.GITHUB_REPOSITORY!==repo||env.GITHUB_REF!=='refs/heads/main'||env.GITHUB_EVENT_NAME!=='workflow_dispatch'||
    env.GITHUB_WORKFLOW_REF!==`${repo}/.github/workflows/${workflow}@refs/heads/main`||env.GOOGLE_RELEASE_HOLD!=='false'||
    !isSha(sha)||(env.RELEASE_PINNED_SHA??env.GITHUB_SHA)!==sha||!validId(runId)||!validId(runAttempt)||!token?.trim())throw Error('RELEASE_CLAIM_IDENTITY_REQUIRED');
 // No marker can be created by a stale or wrong-input run.
 await verifyCI(env,{request,attempts:1});
 await verifyRules({token,request});
 return reserveExactRelease({sha,token,runId,runAttempt,request},{verify:()=>verifyCI(env,{request,attempts:1})});
}

export async function reserveExactRelease({sha,token,runId,runAttempt,scope='root',request=fetch},{verify=async()=>{}}={}){
 if(scope!=='root'||!validId(runId)||!validId(runAttempt))throw Error('RELEASE_CLAIM_IDENTITY_REQUIRED');
 const options={sha,token,scope,request};
 const existing=await readApprovedReleaseClaim(options);
 if(existing)return {...existing,owner:existing.runId===Number(runId),createdThisCall:false};
 const tag=tagName(sha,scope);
 const created=await requestGit('git/tags',{token,request,method:'POST',body:{
  tag,message:claimMessage(runId,runAttempt),object:sha,type:'commit',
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
 const pointer=await readMarkerPointer(options);
 if(!pointer)throw Error('RELEASE_CLAIM_UNCERTAIN');
 if(createdThisCall&&pointer.tagObjectSha===object&&pointer.runId===Number(runId)&&
   pointer.creationAttempt===Number(runAttempt)){
  return {...pointer,owner:true,createdThisCall:true,witness:releaseMarkerWitness(pointer)};
 }
 // An uncertain POST or an existing matching run cannot manufacture its
 // own proof afterward. A completed earlier verified witness may be reused.
 const verified=await readApprovedReleaseClaim(options);
 return {...verified,owner:verified.runId===Number(runId),createdThisCall:false};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const result=await claimApprovedRelease(process.env);
  let witnessOutputs='';
  if(result.createdThisCall){
   if(!result.witness||!process.env.RUNNER_TEMP)throw Error('RELEASE_MARKER_WITNESS_STAGING_REQUIRED');
   const file=join(process.env.RUNNER_TEMP,result.witness.name);
   writeFileSync(file,result.witness.subject,{encoding:'utf8',flag:'wx',mode:0o600});
   witnessOutputs=`witness_path=${file}\nwitness_digest=${result.witness.digest}\n`;
  }
  appendFileSync(process.env.GITHUB_OUTPUT,`owner=${result.owner}\nowner_run_id=${result.runId}\n${witnessOutputs}`);
  console.log(JSON.stringify({owner:result.owner,runId:result.runId,creationAttempt:result.creationAttempt,createdThisCall:result.createdThisCall}));
 }catch(error){console.error(error.message);process.exitCode=1;}
}
