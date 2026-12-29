import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { customerCandidateEnabled } from './customer-candidate-feature';
import { getInvictaWorkspace } from './provisioning';
import { getConnectionCredentialForUser } from '@/lib/connections/service';
import { inspectCustomerWorkspace } from './customer-workspace-inspection';
import { createCustomerModelAdapter } from './customer-model-adapter';
import { getInvictaComputeGate } from './compute-tier';
import { prepareCustomerCandidate, publishCustomerCandidate,
  type CandidateJob,type CandidateCheckpoint,type CandidateResult,type JobStore,type InferenceReceipt,
} from './customer-coding-candidate';

/** Database-backed adapter for the dedicated worker. No customer code is
 * persisted here; only scoped source-blob identities and immutable receipts. */
export function createCustomerCandidateStore(db:SupabaseClient<any>):JobStore {
  const transition=async(runId:string,ownerId:string,action:string,payload:unknown={})=>{
    const {data,error}=await db.rpc('transition_invicta_candidate_v1',
      {p_run_id:runId,p_owner_id:ownerId,p_action:action,p_payload:payload});
    if(error)throw new Error('INVICTA_CANDIDATE_TRANSITION_UNVERIFIED');
    return data as Record<string,unknown>|null;
  };
  async function row(runId:string,ownerId:string) {
    const {data,error}=await db.from('invicta_candidate_jobs').select('*').eq('run_id',runId).eq('owner_id',ownerId).maybeSingle();
    if(error)throw new Error('INVICTA_CANDIDATE_LEDGER_UNAVAILABLE');
    return data as any;
  }
  return {
    async load(runId,ownerId) {
      const j=await row(runId,ownerId);
      if(!j||j.state==='refunded')return null;
      return {runId:j.run_id,ownerId:j.owner_id,scope:j.scope,goal:j.goal,path:j.path,baseSha:j.base_sha,
        modelId:j.model_id,intensity:j.intensity,creditReceiptId:j.credit_receipt_id,creditCost:j.credit_cost,state:j.state};
    },
    async verifyCredit(job){
      const j=await row(job.runId,job.ownerId);
      if(!j||j.state==='refunded'||j.credit_receipt_id!==job.creditReceiptId||j.credit_cost!==job.creditCost)return false;
      const {data,error}=await db.from('user_app_credit_ledger')
        .select('user_id,app_slug,credits_delta,metadata').eq('id',job.creditReceiptId).eq('user_id',job.ownerId).maybeSingle();
      const l=data as unknown as {user_id:string;app_slug:string;credits_delta:number;metadata:Record<string,unknown>}|null;
      return !error&&!!l&&l.user_id===job.ownerId&&l.app_slug==='invicta'&&l.credits_delta===-job.creditCost&&l.metadata?.invicta_run_id===job.runId;
    },
    async beginInference(job){const r=await transition(job.runId,job.ownerId,'begin_inference');return typeof r?.dispatch_id==='string'?r.dispatch_id:null},
    async recordInference(job,receipt:InferenceReceipt){return (await transition(job.runId,job.ownerId,'record_inference',receipt))?.ok===true},
    async saveCheckpoint(job,checkpoint:CandidateCheckpoint){return (await transition(job.runId,job.ownerId,'checkpoint',checkpoint))?.ok===true},
    async loadCheckpoint(runId,ownerId){const j=await row(runId,ownerId);return (j?.checkpoint as CandidateCheckpoint|null)??null},
    async recordStaged(job,result:CandidateResult){return (await transition(job.runId,job.ownerId,'staged',result))?.ok===true},
  };
}

/**
 * A dedicated customer candidate worker entrypoint; it has no shell,
 * Supabase mutation tool or global platform-repository executor. It remains
 * separate from the Admin Studio queue. Service enablement is shared with
 * public admission; execution rechecks the owner-bound workspace and ledger.
 */
export async function runCustomerCodingCandidate(db:SupabaseClient<any>,runId:string,ownerId:string) {
  if(!customerCandidateEnabled(ownerId))throw new Error('INVICTA_CUSTOMER_CANDIDATE_DISABLED');
  const store=createCustomerCandidateStore(db);
  const job=await store.load(runId,ownerId);
  if(!job)throw new Error('INVICTA_CANDIDATE_MISSING');
  let ownedDispatchId:string|null=null;
  const workerStore={...store,beginInference:async(candidate:CandidateJob)=>{
    const dispatchId=await store.beginInference(candidate);
    if(dispatchId)ownedDispatchId=dispatchId;
    return dispatchId;
  }};
  const dependencies={
    store:workerStore,fetch,
    credential:(userId:string)=>getConnectionCredentialForUser({userId,provider:'github'}),
    verifyWorkspace:async(scope:CandidateJob['scope'])=>{
      const current=await getInvictaWorkspace(db,scope.user_id);
      if(!current||current.id!==scope.workspace_id||current.status!=='ready'||!current.github_connected||
        !current.supabase_connected||current.github_repo_full_name!==scope.repo||current.supabase_project_ref!==scope.project_ref) {
        throw new Error('INVICTA_CANDIDATE_SCOPE_CHANGED');
      }
      return inspectCustomerWorkspace(scope,{credential:(userId,provider)=>getConnectionCredentialForUser({userId,provider}),fetch});
    },
    adapter:async(profile:Parameters<typeof createCustomerModelAdapter>[2])=>createCustomerModelAdapter(db,job,profile,undefined,await getInvictaComputeGate(db,job.ownerId)),
  };
  try{
    await prepareCustomerCandidate(dependencies,runId,ownerId);
    return await publishCustomerCandidate(dependencies,runId,ownerId);
  }catch(cause){
    // The SQL refund RPC permits a true pre-write failure only. An unknown
    // provider dispatch or checkpointed/possibly-written branch is fenced
    // and must be reconciled instead of automatically charging or replaying.
    try { await db.rpc('transition_invicta_candidate_v1',
      {p_run_id:runId,p_owner_id:ownerId,p_action:'refund',p_payload:{dispatchId:ownedDispatchId}}); } catch { /* reservation remains for reconciliation */ }
    throw cause;
  }
}
