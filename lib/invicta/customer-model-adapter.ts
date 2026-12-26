import 'server-only';
import type { SupabaseClient } from '@/lib/supabase';
import { ElevateProvider } from '@/lib/ai/providers/elevate';
import { GeminiProvider } from '@/lib/ai/providers/gemini';
import { OpenAIProvider } from '@/lib/ai/providers/openai';
import { resolveOwnedModelConnection } from '@/lib/ai/providers/owned-model-config.mjs';
import { executePaidInference, reservePaidInference, paidArtifactFingerprint } from '@/lib/ai/paid-inference-gateway';
import { getInvictaModel, getInvictaIntensity, exactInvictaModelRoute, INVICTA_CANDIDATE_BUDGETS } from './model-catalog';
import type { InvictaIntensity } from './model-catalog';
import type { CandidateJob, ExactModelAdapter } from './customer-coding-candidate';

type InferenceBudgets = Readonly<Record<InvictaIntensity, Readonly<{ promptBytes: number; completionTokens: number }>>>;

/**
 * No call to aiChat: its canonical provider fallback would violate the
 * explicit model and selected price. Only the exact provider client may run.
 * Cloudflare's current adapter does not produce usage receipts, so it is
 * deliberately unavailable until a verified receipt is implemented.
 * Unconfigured external paid scopes remain denied by the existing governor.
 */
export function createCustomerModelAdapter(
  db: SupabaseClient,
  job: Pick<CandidateJob, 'modelId' | 'intensity' | 'ownerId' | 'runId'>,
  profile:{provider:ExactModelAdapter['provider'];model:string;intensity:CandidateJob['intensity']},
  budgets: InferenceBudgets = INVICTA_CANDIDATE_BUDGETS,
): ExactModelAdapter | null {
  const catalog=getInvictaModel(job.modelId);
  const route=exactInvictaModelRoute(job.modelId);
  if (!route||profile.provider!==route.provider||profile.model!==route.model||profile.intensity!==job.intensity) return null;
  if (profile.provider==='cloudflare') return null; // no actual usage receipt
  const client=profile.provider==='elevate'? new ElevateProvider() : profile.provider==='gemini'? new GeminiProvider() : new OpenAIProvider({maxRetries:0});
  const tier=profile.provider==='elevate'?resolveOwnedModelConnection().tier:undefined;
  return {
    provider:profile.provider,model:profile.model,
    ...(tier==='cpu'||tier==='gpu'?{tier}:{}),
    available:async()=>client.isAvailable()&&(profile.provider!=='elevate'||profile.intensity!=='deep'||tier==='gpu'),
    invoke:async(input)=>{
      if (input.model!==profile.model||input.intensity!==profile.intensity||!client.isAvailable()||
          !Object.hasOwn(budgets, input.intensity)||
          !Number.isSafeInteger(input.maxTokens)||input.maxTokens<1||input.maxTokens>budgets[input.intensity].completionTokens||
          Buffer.byteLength(input.prompt)>budgets[input.intensity].promptBytes||
          (profile.provider==='elevate'&&profile.intensity==='deep'&&tier!=='gpu')) throw new Error('INVICTA_SELECTED_MODEL_UNAVAILABLE');
      const dispatch=async()=>{
        try{
          return await client.chat({
            model:profile.model,strictModelReceipt:true,jsonMode:true,maxTokens:input.maxTokens,
            messages:[{role:'user',content:input.prompt}],temperature:0.1,
            correlationId:input.dispatchId,signal:AbortSignal.timeout(240000),
          });
        }catch(cause){
          const message=cause instanceof Error?cause.message:'';
          if(/timeout|timed out|aborted|connection reset/i.test(message)) throw new Error('Invicta provider timeout; reconciliation required', { cause });
          throw new Error('Invicta selected provider rejected the request', { cause });
        }
      };
      let result, billingRequestId:string|undefined;
      if(profile.provider==='elevate'){
        result=await dispatch();
      }else{
        // Existing ledger reserves the explicit provider/model under the
        // customer's authorized scope; never bootstrap a budget automatically.
        const projection=Math.ceil(catalog.modeledServeCostUsd*getInvictaIntensity(job.intensity).consumptionMultiplier*1_000_000);
        if(!Number.isSafeInteger(projection)||projection<=0)throw new Error('INVICTA_PROVIDER_BUDGET_UNAVAILABLE');
        const execution=await executePaidInference({db,authorize:()=>reservePaidInference(db,{
          scopeKey:'invicta:'+job.ownerId,actorId:job.ownerId,runId:job.runId,
          artifactFingerprint:paidArtifactFingerprint({runId:job.runId,dispatchId:input.dispatchId,provider:profile.provider,model:profile.model}),
          idempotencyKey:'invicta-candidate:'+job.runId+':'+input.dispatchId,
          provider:profile.provider,model:profile.model,operation:'invicta-candidate',projectedCostMicros:projection,
        }),dispatch});
        if(execution.decision!=='approved'||!execution.value||!execution.requestId) throw new Error('INVICTA_PAID_INFERENCE_NOT_AUTHORIZED');
        result=execution.value;billingRequestId=execution.requestId;
      }
      if(result.model!==profile.model||!result.usage)throw new Error('INVICTA_MODEL_RECEIPT_UNVERIFIED');
      return {provider:profile.provider,model:result.model,content:result.content,usage:result.usage,...(billingRequestId?{billingRequestId}:{})};
    },
  };
}
