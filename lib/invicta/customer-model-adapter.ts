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
import type { InvictaComputeGate } from './compute-tier';
import type { CandidateJob, ExactModelAdapter } from './customer-coding-candidate';

type InferenceBudgets = Readonly<Record<InvictaIntensity, Readonly<{ promptBytes: number; completionTokens: number }>>>;

/**
 * One customer-model invoke's outer ceiling (Dec 28, 2026 — the
 * timeout fix). The old hard-coded 240s was sized for warm calls:
 * it cut GPU calls while the scale-to-zero service was still
 * waking (measured cold path on the live GPU service,
 * ops-owned-model-probe, Dec 29, 2026: the platform was still
 * holding the first request at 301s when the HTTP client's 300s
 * headers timeout cut it; first inference landed ~341s after the
 * first request; warm calls ~0.1s), and it cut CPU-tier
 * whole-page generations that legitimately run 110-220s warm
 * (provider_usage_ledger, Dec 28-29, 2026). This ceiling is the
 * invoke's outer bound, not its expected duration: it covers the
 * full measured cold path plus a split-call generation (and the
 * provider's one same-tier wake retry inside it), while the
 * operative per-attempt windows live in the provider
 * (elevateRequestTimeoutForTierMs: GPU 480s default under that
 * service's 900s platform deadline; CPU 210s default under its
 * 300s deadline). A call cut here is never replayed by the
 * adapter — the timeout error names reconciliation, and the
 * dispatch it may have left running server-side settles through
 * the job's own reconciliation, exactly as before.
 */
export const INVICTA_MODEL_INVOKE_TIMEOUT_MS = 600_000;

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
  computeGate?: Pick<InvictaComputeGate, 'tier'>,
): ExactModelAdapter | null {
  const catalog=getInvictaModel(job.modelId);
  const route=exactInvictaModelRoute(job.modelId);
  if (!route||profile.provider!==route.provider||profile.model!==route.model||profile.intensity!==job.intensity) return null;
  const client=profile.provider==='elevate'? new ElevateProvider() : profile.provider==='gemini'? new GeminiProvider() : profile.provider==='cloudflare'? new CloudflareProvider() : new OpenAIProvider({maxRetries:0});
  // Subscription-gated compute tiers (owner rule, Dec 28, 2026,
  // 11:51 PM ET; the gate itself is lib/invicta/compute-tier.ts):
  // the GPU tier is a paying-customer capability. A customer on an
  // active paid plan (Personal, Pro, Business) is resolved with a
  // GPU request; free, trial, standard, and pay-as-you-go standing
  // resolve to the standard (CPU) tier ONLY — the GPU does not
  // start for them at any intensity. Callers resolve the job
  // owner's gate and pass it in; an adapter built without a gate
  // defaults to the standard tier, so no caller can wake the GPU
  // by omission. Within the requested tier the resolver stays
  // honest: a GPU request whose endpoint is not configured or not
  // armed resolves to the CPU fallback and `tier` says so, and a
  // 'deep' job — whose price promises the GPU tier — is available
  // only when the resolved tier is GPU, exactly as before; for a
  // standard-tier customer deep is simply not available. The
  // provider call carries the same request (inferenceTier below),
  // and the provider's transport-level tier fallback still applies
  // inside the requested tier's terms: a GPU attempt that fails at
  // the transport level may serve from CPU and says so on the
  // receipt — for 'deep' the adapter still rejects a non-GPU
  // serving, because a deep job's price promises the GPU tier.
  // PARIS's own repair inference never uses this adapter and keeps
  // its existing tiering; this rule governs customer load only.
  const requestedTier: 'gpu' | 'cpu' = computeGate?.tier ?? 'cpu';
  const ownedConnection=profile.provider==='elevate'?resolveOwnedModelConnection(process.env,{tier:requestedTier}):undefined;
  const tier=ownedConnection?.tier;
  // Cloudflare availability is its credential pair: the model is the
  // customer's selection, not the platform's configured default, so
  // the provider's own isAvailable (which also requires a configured
  // CLOUDFLARE_AI_MODEL) does not apply to this lane. For the owned
  // stack, availability is the GPU-preference resolution's own
  // configured flag (the legacy default connection the provider's
  // isAvailable probes is not the connection this adapter serves).
  const providerAvailable=()=>profile.provider==='cloudflare'?cloudflareCredentialsConfigured():profile.provider==='elevate'?Boolean(ownedConnection?.configured):client.isAvailable();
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
            correlationId:input.dispatchId,signal:AbortSignal.timeout(INVICTA_MODEL_INVOKE_TIMEOUT_MS),
            ...(profile.provider==='elevate'?{inferenceTier:requestedTier as 'gpu'|'cpu',inferencePool:'customer' as const}:{}),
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
        // up into this job's studio run and job record. The SERVED tier
        // rides the same row (inference_tier, migration 20261229030000):
        // the tier the provider reports it served from — GPU only when
        // the gate requested it and the endpoint actually served —
        // so cost per subscriber and the subscription gate itself are
        // provable from the ledger, per account, per job.
        const startedAt=Date.now();
        result=await dispatch();
        if(result.usage){
          await recordProviderUsage(db,{
            scopeKey:'invicta:'+job.ownerId,actorId:job.ownerId,runId:job.runId,
            artifactFingerprint:paidArtifactFingerprint({runId:job.runId,dispatchId:input.dispatchId,provider:profile.provider,model:profile.model}),
            provider:'elevate',model:result.model,operation:'invicta-candidate',
            inputUnits:result.usage.promptTokens,outputUnits:result.usage.completionTokens,
            latencyMs:Date.now()-startedAt,
            inferenceTier:(result.inferenceTier==='gpu'||result.inferenceTier==='cpu')?result.inferenceTier:(tier??null),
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
