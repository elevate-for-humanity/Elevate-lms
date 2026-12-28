import 'server-only';
import type { SupabaseClient } from '@/lib/supabase';
import { ElevateProvider } from '@/lib/ai/providers/elevate';
import { GeminiProvider } from '@/lib/ai/providers/gemini';
import { OpenAIProvider } from '@/lib/ai/providers/openai';
import { CloudflareProvider, cloudflareCredentialsConfigured } from '@/lib/ai/providers/cloudflare';
import { resolveOwnedModelConnection } from '@/lib/ai/providers/owned-model-config.mjs';
import { executePaidInference, recordProviderUsage, reservePaidInference, paidArtifactFingerprint, usageFromChatResult } from '@/lib/ai/paid-inference-gateway';
import { getInvictaModel, getInvictaIntensity, exactInvictaModelRoute, INVICTA_CANDIDATE_BUDGETS } from './model-catalog';
import type { InvictaIntensity } from './model-catalog';
import type { CandidateJob, ExactModelAdapter } from './customer-coding-candidate';

type InferenceBudgets = Readonly<Record<InvictaIntensity, Readonly<{ promptBytes: number; completionTokens: number }>>>;

/**
 * No call to aiChat: its canonical provider fallback would violate the
 * explicit model and selected price. Only the exact provider client may run.
 * Every external provider (Gemini, OpenAI, Cloudflare Workers AI) runs
 * under the paid-inference governor: the customer's own Invicta scope
 * must hold a policy (seeded by the general-lane admission RPC on first
 * external-model admission) or the reservation is denied and no
 * dispatch happens. Cloudflare serves the customer-selected Workers AI
 * model under strictModelReceipt and returns its usage record; a
 * response without usage fails the receipt check instead of passing
 * silently.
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
  const client=profile.provider==='elevate'? new ElevateProvider() : profile.provider==='gemini'? new GeminiProvider() : profile.provider==='cloudflare'? new CloudflareProvider() : new OpenAIProvider({maxRetries:0});
  // Customer studio jobs are waited-on work. 'deep' intensity is the GPU
  // tier's job: resolve with a GPU preference so `tier` names the tier
  // that would actually serve — 'gpu' only when the GPU endpoint is
  // configured and enabled, otherwise the CPU fallback the resolver
  // reports, which keeps deep honestly unavailable below.
  const tier=profile.provider==='elevate'?resolveOwnedModelConnection(process.env,profile.intensity==='deep'?{tier:'gpu'}:{}).tier:undefined;
  // Cloudflare availability is its credential pair: the model is the
  // customer's selection, not the platform's configured default, so
  // the provider's own isAvailable (which also requires a configured
  // CLOUDFLARE_AI_MODEL) does not apply to this lane.
  const providerAvailable=()=>profile.provider==='cloudflare'?cloudflareCredentialsConfigured():client.isAvailable();
  return {
    provider:profile.provider,model:profile.model,
    ...(tier==='cpu'||tier==='gpu'?{tier}:{}),
    available:async()=>providerAvailable()&&(profile.provider!=='elevate'||profile.intensity!=='deep'||tier==='gpu'),
    invoke:async(input)=>{
      if (input.model!==profile.model||input.intensity!==profile.intensity||!providerAvailable()||
          !Object.hasOwn(budgets, input.intensity)||
          !Number.isSafeInteger(input.maxTokens)||input.maxTokens<1||input.maxTokens>budgets[input.intensity].completionTokens||
          Buffer.byteLength(input.prompt)>budgets[input.intensity].promptBytes||
          (profile.provider==='elevate'&&profile.intensity==='deep'&&tier!=='gpu')) throw new Error('INVICTA_SELECTED_MODEL_UNAVAILABLE');
      const dispatch=async()=>{
        try{
          const served=await client.chat({
            model:profile.model,strictModelReceipt:true,jsonMode:true,maxTokens:input.maxTokens,
            messages:[{role:'user',content:input.prompt}],temperature:0.1,
            correlationId:input.dispatchId,signal:AbortSignal.timeout(240000),
            ...(profile.provider==='elevate'&&profile.intensity==='deep'?{inferenceTier:'gpu' as const}:{}),
          });
          // A deep job is a GPU-tier job: if the provider degraded it to
          // the CPU tier (its honest fallback for unmetered chat), the
          // selected route did not serve — fail as unavailable rather
          // than billing a deep job for a CPU serving.
          if(profile.provider==='elevate'&&profile.intensity==='deep'&&served.inferenceTier!=='gpu')
            throw new Error('INVICTA_SELECTED_MODEL_UNAVAILABLE');
          return served;
        }catch(cause){
          const message=cause instanceof Error?cause.message:'';
          if(/timeout|timed out|aborted|connection reset/i.test(message)) throw new Error('Invicta provider timeout; reconciliation required', { cause });
          throw new Error('Invicta selected provider rejected the request', { cause });
        }
      };
      let result, billingRequestId:string|undefined;
      if(profile.provider==='elevate'){
        // The owned stack never passes the paid-inference governor, so it
        // was never metered. Record the call's real usage + allocated
        // Cloud Run cost in the usage ledger (best-effort: metering must
        // never fail a customer job), which also rolls the actual cost
        // up into this job's studio run and job record.
        const startedAt=Date.now();
        result=await dispatch();
        if(result.usage){
          await recordProviderUsage(db,{
            scopeKey:'invicta:'+job.ownerId,actorId:job.ownerId,runId:job.runId,
            artifactFingerprint:paidArtifactFingerprint({runId:job.runId,dispatchId:input.dispatchId,provider:profile.provider,model:profile.model}),
            provider:'elevate',model:result.model,operation:'invicta-candidate',
            inputUnits:result.usage.promptTokens,outputUnits:result.usage.completionTokens,
            latencyMs:Date.now()-startedAt,
          }).catch(()=>undefined);
        }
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
        }),dispatch,usageOf:usageFromChatResult,meterAs:{provider:profile.provider,model:profile.model}});
        if(execution.decision!=='approved'||!execution.value||!execution.requestId) throw new Error('INVICTA_PAID_INFERENCE_NOT_AUTHORIZED');
        result=execution.value;billingRequestId=execution.requestId;
      }
      if(result.model!==profile.model||!result.usage)throw new Error('INVICTA_MODEL_RECEIPT_UNVERIFIED');
      return {provider:profile.provider,model:result.model,content:result.content,usage:result.usage,...(billingRequestId?{billingRequestId}:{})};
    },
  };
}
