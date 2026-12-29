import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getInvictaWorkspace } from './provisioning';
import { getConnectionCredentialForUser } from '@/lib/connections/service';
import { inspectCustomerWorkspace } from './customer-workspace-inspection';
import { createCustomerCandidateStore } from './customer-candidate-store';
import { createCustomerModelAdapter } from './customer-model-adapter';
import { preflightCustomerCodingCandidate, type CandidateJob } from './customer-coding-candidate';
import { getInvictaCreditBalance } from './credits';
import { INVICTA_REGULAR_CREDITS_BUY_CTA } from './credit-policy';
import type { DirectInvictaJobResult } from './direct-job';

import { customerCandidateEnabled } from './customer-candidate-feature';

/**
 * Limited, disabled-by-default customer source-candidate mode. It never
 * uses the global Admin checkout. External model billing and automatic
 * customer code execution remain unavailable until independently verified.
 */
export async function admitCustomerSourceCandidate(db:SupabaseClient<any>,userId:string,input:{
  requestId:string;goal:string;path:string;baseSha:string;model:CandidateJob['modelId'];intensity:CandidateJob['intensity'];
}):Promise<DirectInvictaJobResult> {
  const refuse=(error:string,code='CUSTOMER_EXECUTOR_UNAVAILABLE',status=503):DirectInvictaJobResult=>({ok:false,status,code,error});
  if(!customerCandidateEnabled(userId))return refuse('Customer source-candidate execution is not enabled. No credits were charged.');
  // First bounded production-validation lane is owned inference only.
  // External provider adapters must be proven with their own approved
  // budget before admitting a customer's credits.
  if(input.model!=='elevate')return refuse('This selected model has not passed customer-run acceptance. No credits were charged.','SELECTED_MODEL_UNAVAILABLE');
  if(!/^[a-f0-9]{40}$/.test(input.baseSha))return refuse('Specify the verified immutable base commit from your workspace check.','BASE_SHA_REQUIRED',400);
  const present=await db.from('invicta_candidate_jobs').select('run_id,scope,goal,path,base_sha,model_id,intensity,credit_receipt_id,credit_cost,state')
    .eq('owner_id',userId).eq('request_id',input.requestId).maybeSingle();
  if(present.error)return refuse('Candidate admission could not be checked. No additional credits were charged.');
  let receipt:any;
  if(present.data){
    const prior=present.data;
    if(prior.goal!==input.goal||prior.path!==input.path||prior.base_sha!==input.baseSha||
       prior.model_id!==input.model||prior.intensity!==input.intensity)return refuse('This request ID already belongs to a different candidate.','IDEMPOTENCY_COLLISION',409);
    receipt={status:'accepted',run_id:prior.run_id,scope:prior.scope,credit_cost:prior.credit_cost,credit_receipt_id:prior.credit_receipt_id,state:prior.state};
  }else{
    const workspace=await getInvictaWorkspace(db,userId).catch(()=>null);
    if(!workspace||workspace.status!=='ready'||!workspace.github_connected||!workspace.supabase_connected||
      !workspace.github_repo_full_name||!workspace.supabase_project_ref)return refuse('The owned workspace could not be verified. No credits were charged.','WORKSPACE_NOT_READY',403);
    const scope={user_id:userId,workspace_id:workspace.id,repo:workspace.github_repo_full_name,project_ref:workspace.supabase_project_ref};
    // This ephemeral draft is only used by a read-only preflight. No job,
    // credit, dispatch or provider call is created until the atomic RPC.
    const draft:CandidateJob={runId:input.requestId,ownerId:userId,scope,goal:input.goal,path:input.path,baseSha:input.baseSha,
      modelId:input.model,intensity:input.intensity,creditReceiptId:input.requestId,creditCost:0,state:'reserved'};
    try{
      await preflightCustomerCodingCandidate({
        store:createCustomerCandidateStore(db),fetch,
        credential:(id)=>getConnectionCredentialForUser({userId:id,provider:'github'}),
        verifyWorkspace:(s)=>inspectCustomerWorkspace(s,{credential:(id,provider)=>getConnectionCredentialForUser({userId:id,provider}),fetch}),
        adapter:async(profile)=>createCustomerModelAdapter(db,draft,profile),
      },draft);
    }catch{return refuse('Customer source candidate preflight did not pass. Check the exact model, immutable repository base, ownership, file scope and execution settings. No credits were charged.','CANDIDATE_PREFLIGHT_UNVERIFIED');}
    const {data,error}=await db.rpc('admit_invicta_candidate_v1',{p_user_id:userId,p_request_id:input.requestId,
      p_goal:input.goal,p_path:input.path,p_base_sha:input.baseSha,p_model:input.model,p_intensity:input.intensity});
    if(error)return refuse('Admission receipt could not be read. Retry the same request ID to reconcile; do not submit another job.','ADMISSION_RECEIPT_UNVERIFIED');
    receipt=data;
  }
  if(receipt?.status==='capacity')return refuse('Your session limit is reached. No credits were charged.','PARALLEL_SESSION_LIMIT',429);
  if(receipt?.status==='insufficient_credits')return {ok:false,status:403,code:'INSUFFICIENT_CREDITS',error:'Your Invicta credits cannot reserve this candidate. Candidates spend your regular credits — your Browser work credits are a separate purse. Buy more credits to keep building.',upgradeUrl:INVICTA_REGULAR_CREDITS_BUY_CTA.url,purse:'regular'};
  if(receipt?.status==='access_denied')return refuse('Active access is required. No credits were charged.','ACCESS_DENIED',403);
  if(receipt?.status!=='accepted'||typeof receipt.run_id!=='string'||receipt.scope?.user_id!==userId||
    typeof receipt.scope.repo!=='string'||typeof receipt.scope.project_ref!=='string'||typeof receipt.credit_receipt_id!=='string')
      return refuse('Candidate admission receipt is unverified; reconcile the same request ID.','ADMISSION_RECEIPT_UNVERIFIED');
  const status=receipt.state==='staged'?'done':receipt.state==='refunded'?'failed':'pending';
  return {ok:true,runId:receipt.run_id,kind:'studio',creditCost:receipt.state==='refunded'?0:receipt.credit_cost,creditReceiptId:receipt.credit_receipt_id,
    creditBalance:await getInvictaCreditBalance(db,userId).catch(()=>null),model:input.model,intensity:input.intensity,environment:'auto',
    plan:{id:'invicta-candidate:'+input.requestId,goal:input.goal,status,stepCount:1,
      steps:[{order:1,title:'Stage bounded source candidate (no tests or deployment)',runner:'invicta-customer-candidate',status}]},
    target:{repo:receipt.scope.repo,repoUrl:'https://github.com/'+receipt.scope.repo,supabaseProjectRef:receipt.scope.project_ref,supabaseProjectName:null}};
}
