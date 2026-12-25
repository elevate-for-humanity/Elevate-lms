import {pathToFileURL} from 'node:url';
import {google,PROJECT,loadGoogleConfig} from './runtime-config.mjs';
import {modelCredential} from './deploy-owned-llm.mjs';
import {acceptOwnedCpuModel} from './accept-owned-cpu-model.mjs';
const name='elevate-owned-cpu-llm';
// Cloud Run keeps two minimums: service-level run.googleapis.com/minScale
// (--min) and revision-template autoscaling.knative.dev/minScale
// (--min-instances). The deploy sets both to 1, so a warm service legitimately
// reports template minScale '1'. The old gate demanded template '0' and only
// updated --min, so it always threw MODEL_IDLE_TOPOLOGY_UNVERIFIED on the
// warm service it existed to scale down, and would have left the revision
// reservation in place even if it had passed. Both levels are handled here.
function minimums(state){
 return {
  service:state.metadata?.annotations?.['run.googleapis.com/minScale']||'0',
  template:state.spec?.template?.metadata?.annotations?.['autoscaling.knative.dev/minScale']||'0',
 };
}
function valid(state){
 const c=state.spec?.template?.spec?.containers?.[0],traffic=state.status?.traffic?.filter(x=>x.percent>0)||[];
 const min=minimums(state);
 return state.metadata?.name===name&&c?.resources?.limits?.cpu==='8'&&c?.resources?.limits?.memory==='16Gi'&&
  new RegExp('^us-central1-docker\\.pkg\\.dev/'+PROJECT+'/elevate/owned-cpu-llm@sha256:[a-f0-9]{64}$').test(c?.image||'')&&
  ['0','1'].includes(min.service)&&['0','1'].includes(min.template)&&
  state.status?.conditions?.some(x=>x.type==='Ready'&&x.status==='True')&&traffic.length===1&&traffic[0].percent===100&&
  traffic[0].revisionName===state.status.latestReadyRevisionName&&state.status.latestReadyRevisionName===state.status.latestCreatedRevisionName;
}
// Spec identity ignoring only the minimum being changed (and revision
// bookkeeping a template update legitimately rewrites). Image, resources,
// env and every other field must match exactly.
function normalizedSpec(state){
 const spec=structuredClone(state.spec||{});
 const templateMetadata=spec.template?.metadata;
 if(templateMetadata){
  if(templateMetadata.annotations){
   delete templateMetadata.annotations['autoscaling.knative.dev/minScale'];
   if(!Object.keys(templateMetadata.annotations).length)delete templateMetadata.annotations;
  }
  delete templateMetadata.name;
  delete templateMetadata.generation;
  delete templateMetadata.creationTimestamp;
 }
 return JSON.stringify(spec);
}
export async function reduceModelIdle({read,update,accept}){
 const before=read();if(!valid(before))throw Error('MODEL_IDLE_TOPOLOGY_UNVERIFIED');
 const min=minimums(before);
 if((await accept(before.status.url))?.passed!==true)throw Error('MODEL_IDLE_FUNCTIONAL_ACCEPTANCE_REQUIRED');
 if(min.service==='0'&&min.template==='0')return {service:name,unchanged:true,minimumInstances:0,functionalAcceptance:true};
 try{
  update('0','0');
  const after=read();
  const afterMin=minimums(after);
  if(!valid(after)||afterMin.service!=='0'||afterMin.template!=='0'||
    normalizedSpec(after)!==normalizedSpec(before))throw Error('MODEL_IDLE_READBACK_FAILED');
  // Owner order 2026-12-16: scale to zero accepting the first chat after
  // idle may fail. A cold post-change acceptance failure is recorded, not
  // rolled back into warm billing; only a spec/readback failure rolls back.
  let postChangeAcceptance=false;
  try{postChangeAcceptance=(await accept(after.status.url))?.passed===true;}catch{postChangeAcceptance=false;}
  return {service:name,minimumInstances:0,previousMinimumInstances:Math.max(Number(min.service),Number(min.template)),previousServiceMinimumInstances:Number(min.service),previousTemplateMinimumInstances:Number(min.template),removedReservedCpu:8,removedReservedMemoryGiB:16,imageUnchanged:true,functionalAcceptance:postChangeAcceptance,postChangeAcceptance,coldStartLatencyMeasured:false,policy:'wake on request; no in-flight work is force-stopped'};
 }catch(error){
  const current=read();
  if(normalizedSpec(current)===normalizedSpec(before)){
   update(min.service,min.template);
   const restored=minimums(read());
   if(restored.service!==min.service||restored.template!==min.template)throw Error('MODEL_IDLE_ROLLBACK_READBACK_FAILED');
   throw Error('MODEL_IDLE_CHANGE_ROLLED_BACK');
  }
  throw Error('MODEL_IDLE_CONCURRENT_CHANGE_REQUIRES_REVIEW');
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 // Retired by owner order 2026-12-25 (Elizabeth): the fleet stays warm
 // (see deploy-owned-cpu-model.mjs). This CLI refuses so the Dec 16
 // scale-to-zero policy cannot be re-applied by an automated or
 // accidental run; the exported function remains for its tests and
 // for a future owner order that names it.
 console.error(JSON.stringify({service:name,verifiedSavings:false,reason:'MODEL_IDLE_RETIRED_BY_OWNER_ORDER_20261225'}));process.exit(1);
 try{
  const invokerToken=process.env.MODEL_INVOKER_TOKEN;if(!invokerToken)throw Error('MODEL_IDLE_INVOCATION_IDENTITY_REQUIRED');
  const token=modelCredential(loadGoogleConfig('admin'));
  const scope=['--project='+PROJECT,'--region=us-east1'];
  const result=await reduceModelIdle({read:()=>JSON.parse(google(['run','services','describe',name,...scope,'--format=json'])),update:(service,template)=>google(['run','services','update',name,...scope,'--min='+service,'--min-instances='+template,'--quiet']),accept:base=>acceptOwnedCpuModel({base,token,invokerToken})});
  console.log(JSON.stringify(result));
 }catch(error){console.error(JSON.stringify({service:name,verifiedSavings:false,reason:/^MODEL_IDLE_[A-Z_]+$/.test(error.message||'')?error.message:error.code||'MODEL_IDLE_ACCEPTANCE_UNAVAILABLE'}));process.exitCode=1;}
}
