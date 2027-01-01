import {releaseMarkerWitness} from './release-marker-origin.mjs';

export function markerWitnessFixture({sha,tagObjectSha,runId=123,creationAttempt=1,currentAttempt=creationAttempt,
 now=Date.now(),overrides={},runReadLimit=1,headSha=null}) {
 const repository={full_name:'elevate-for-humanity/Elevate-lms',id:1096408995};
 const subject={sha,scope:'root',tagObjectSha,runId,creationAttempt};
 const witness=releaseMarkerWitness(subject);
 const t=offset=>new Date(now+offset).toISOString();
 const step=(name,number,started,completed)=>({name,number,status:'completed',conclusion:'success',
  started_at:t(started),completed_at:t(completed)});
 const run={id:runId,run_attempt:currentAttempt,head_sha:headSha??sha,repository,head_repository:repository,
  path:'.github/workflows/release-approved-google-web.yml',head_branch:'main',event:'workflow_dispatch',status:'in_progress'};
 const job={id:401,name:'schema-admission',run_id:runId,run_attempt:creationAttempt,head_sha:headSha??sha,
  status:'completed',conclusion:'success',steps:[
   step('Claim exactly one release controller run for this commit',4,-20000,-18000),
   step('Publish exact release marker witness',5,-17000,-12000),
   step('Confirm exact uploaded release marker witness',6,-11000,-10000),
  ]};
 const artifact={id:741,name:witness.name,size_in_bytes:witness.bytes,digest:'sha256:'+witness.digest,
  expired:false,created_at:t(-15000),expires_at:t(3600000),workflow_run:
   {id:runId,repository_id:repository.id,head_repository_id:repository.id,head_branch:'main',head_sha:headSha??sha}};
 const claimTag='efh-approved-release-claim-'+sha;
 let providerReads=0;
 return {subject,witness,run,job,artifact,claimTag,request(url){
  const path=new URL(url).pathname;
  if(path.endsWith('/git/ref/tags/'+claimTag))return Response.json({ref:'refs/tags/'+claimTag,object:{type:'tag',sha:tagObjectSha}});
  if(path.endsWith('/git/tags/'+tagObjectSha))return Response.json({tag:claimTag,message:`elevate-approved-release:v2:${runId}:${creationAttempt}`,sha:tagObjectSha,object:{type:'commit',sha}});
  if(path.endsWith('/actions/runs/'+runId)&&providerReads++<runReadLimit)return Response.json({...run,...overrides.run});
  if(path.endsWith(`/actions/runs/${runId}/attempts/${creationAttempt}/jobs`))return Response.json({total_count:1,jobs:[{...job,...overrides.job}]});
  if(path.endsWith('/actions/runs/'+runId+'/artifacts')){
   if(overrides.artifactStatus)return new Response(null,{status:overrides.artifactStatus});
   const artifacts=overrides.listEntries??[artifact];
   return Response.json({total_count:artifacts.length,artifacts});
  }
  if(path.endsWith('/actions/artifacts/'+artifact.id))return Response.json({...artifact,...overrides.detail});
  // Only the witness's own compare (pin ... run head) is this fixture's to
  // answer. Any other compare belongs to the caller's own stub: a catch-all
  // here pre-empts e.g. the repair-completion tests' ancestry stub and
  // reports their release SHA as diverged from every newer main.
  if(path.endsWith('/compare/'+sha+'...'+(overrides.run?.head_sha??headSha??sha)))return Response.json({status:overrides.compareStatus??'diverged'});
  return null;
 }};
}
