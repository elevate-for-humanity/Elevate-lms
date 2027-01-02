import {beforeEach,expect,it,vi} from 'vitest';
import {applyParisFixtureOr} from './paris-fixture-query';
import { createParisClaimFixture } from './paris-claim-fixture';
let claim: ReturnType<typeof createParisClaimFixture>;
let repair: Record<string, unknown>;
const h=vi.hoisted(()=>({verified:false,claimWon:true,candidate:null as any,updates:[] as any[],probe:vi.fn(),readinessProbe:vi.fn()}));
vi.mock('server-only',()=>({}));
vi.mock('@/lib/devstudio/workflow-github-context',()=>({currentWorkflowGitHubToken:()=> 'signed-workflow-fixture'}));
vi.mock('@/lib/devstudio/github-token',()=>({getGitHubHeaders:async()=>({Authorization:'Bearer fixture'})}));
vi.mock('@/lib/ai/providers/owned-model-health.mjs',()=>({probeOwnedModel:h.probe}));
vi.mock('@/lib/devstudio/paris-retired-provider-readiness',()=>({probeRetiredProviderReadiness:h.readinessProbe}));
vi.mock('@/lib/ai/runtime/repair-events',()=>({readRecentRepairEvents:async()=>[]}));
vi.mock('@/lib/ai/runtime/repair-reconciliation',()=>({reconcileRecoveredRepairs:async()=>({retired:0})}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:async()=>({rpc:(name:string,args:any)=>claim.rpc(name,args,h.claimWon?repair:null,values=>{
 const filters=[['id',args.p_repair_id],['status','queued'],['attempt_count',args.p_attempt],['ledger_revision',args.p_revision]];
 h.updates.push({table:'paris_code_repairs',values,filters});
 repair={...repair,...values};
 }),from:(table:string)=>{
 let values:any;const filters:any[]=[];const disjunctions:string[]=[];
 const read=()=>{
  if(values&&table==='paris_autopilot_policy')return {data:null,error:null};
  if (table === 'paris_code_repairs' && values) {
    h.updates.push({ table, values, filters });
    if (!h.claimWon || !filters.every(([key, value]) => repair[key] === value)) {
      return { data: null, error: null };
    }
    repair = { ...repair, ...values, ledger_revision: Number(repair.ledger_revision) + 1 };
    return { data: repair, error: null };
  }
  if(table==='paris_autopilot_policy')return {data:{enabled:true,actor_id:'owner',pilot_repair_id:'pending'},error:null};
  if(table==='profiles')return {data:{role:'admin'},error:null};
  if (table === 'paris_code_repairs' && filters.some(([key]) => key === 'id')) {
    return { data: filters.every(([key, value]) => repair[key] === value) ? repair : null, error: null };
  }
  if (table === 'paris_code_repairs' && filters.some(([k,v]) => k === 'status' && v === 'queued')) {
    return { data: repair.status === 'queued' ? [{ ...repair, candidate: h.candidate }] : [], error: null };
  }
  return {data:[],error:null,count:0};
 };
 const result=()=>{const outcome=read();return {...outcome,data:applyParisFixtureOr(outcome.data,disjunctions)};};
 const q:any={select:()=>q,eq:(...v:any[])=>{filters.push(v);return q;},in:()=>q,or:(expression:string)=>{disjunctions.push(expression);return q;},gte:()=>q,lte:()=>q,
  order:()=>q,limit:()=>q,range:()=>q,update:(v:any)=>{values=v;return q;},
  single:async()=>result(),maybeSingle:async()=>result(),then:(resolve:any)=>Promise.resolve(resolve(result()))};return q;
}})}));
import {tickParisCodeRepairs} from '@/lib/ai/runtime/code-repair';
async function expectPendingClaim() {
  const result = await tickParisCodeRepairs({ workflowOwnedDispatch: true });
  claim.expectClaim(result, 'pending', repair);
  expect(h.updates).toHaveLength(1);
  expect(h.updates[0].values).toMatchObject({ status: 'dispatched', attempt_count: 1 });
  expect(h.updates[0].filters).toEqual(expect.arrayContaining([
    ['id', 'pending'], ['status', 'queued'], ['attempt_count', 0], ['ledger_revision', 0],
  ]));

}
beforeEach(()=>{
 claim = createParisClaimFixture();
 repair = { id: 'pending', status: 'queued', ledger_revision: 0, attempt_count: 0, source_job_id: null, attempt_history: [] };
 vi.unstubAllEnvs();
 h.verified=false;h.claimWon=true;h.candidate={kind:'planner-checkpoint'};h.updates=[];h.probe.mockReset();h.readinessProbe.mockReset();
 h.probe.mockImplementation(async()=>({configured:true,verified:h.verified,status:h.verified?'reachable':'request_failed'}));
 h.readinessProbe.mockResolvedValue({verified:true,status:'read_authorization_verified'});
 vi.stubEnv('AI_PROVIDER','elevate');
 vi.stubGlobal('fetch',vi.fn(async(input:any)=>{
  const url=String(input);
  if(url.includes('/git/ref/heads/main'))return Response.json({object:{sha:'a'.repeat(40)}});
  if(url.includes('/git/ref/tags/efh-approved-release-claim-')||
     url.includes('/contents/scripts/gcp/claim-approved-release.mjs?ref='))return new Response(null,{status:404});
  if(url.includes('/actions/runs?'))return Response.json({workflow_runs:[]});
  throw Error('Unexpected fixture request: '+url);
 }));
});
it('keeps an unavailable-model repair queued without spending an attempt or dispatching',async()=>{
 expect(await tickParisCodeRepairs({workflowOwnedDispatch:true})).toMatchObject({dispatched:0,awaitingProvider:true,reason:'OWNED_MODEL_READINESS_UNVERIFIED'});
 expect(h.probe).toHaveBeenCalledOnce();expect(h.updates).toEqual([]);
 claim.expectNoClaim();
 expect(vi.mocked(fetch).mock.calls.some(([,options])=>(options as any)?.method==='POST')).toBe(false);
});
it('a recovered provider admits exactly one fenced claim with the original attempt count',async()=>{
 h.verified=true;
 await expectPendingClaim();
});
it('a readiness exception or a lost queue claim never acknowledges dispatch',async()=>{
 h.probe.mockRejectedValueOnce(new Error('fixture transport failure'));
 expect(await tickParisCodeRepairs({workflowOwnedDispatch:true})).toMatchObject({awaitingProvider:true,dispatched:0});
 expect(h.updates).toEqual([]);
 h.verified=true;h.claimWon=false;
 expect(await tickParisCodeRepairs({workflowOwnedDispatch:true})).toEqual({enabled:true,dispatched:0});
 claim.expectNoClaim();
});
it('the removed OwnEngine opt-in is inert: an unavailable owned model admits nothing even with the legacy env value set',async()=>{
 vi.stubEnv('PARIS_REPAIR_ENGINE','openhands');h.candidate=null;
 expect(await tickParisCodeRepairs({workflowOwnedDispatch:true})).toMatchObject({dispatched:0,awaitingProvider:true,reason:'OWNED_MODEL_READINESS_UNVERIFIED'});
 expect(h.readinessProbe).not.toHaveBeenCalled();expect(h.probe).toHaveBeenCalledOnce();expect(h.updates).toEqual([]);
 expect(vi.mocked(fetch).mock.calls.some(([,options])=>(options as any)?.method==='POST')).toBe(false);
});
it('no OwnEngine configuration state can change admission: the owned model alone gates it',async()=>{
 vi.stubEnv('PARIS_REPAIR_ENGINE','openhands');h.candidate=null;
 h.readinessProbe.mockResolvedValue({verified:false,status:'not_configured'});
 expect(await tickParisCodeRepairs({workflowOwnedDispatch:true})).toMatchObject({dispatched:0,awaitingProvider:true,reason:'OWNED_MODEL_READINESS_UNVERIFIED'});
 expect(h.updates).toEqual([]);expect(h.probe).toHaveBeenCalledOnce();expect(h.readinessProbe).not.toHaveBeenCalled();
});
it.each(['authorization_failed','provider_request_failed','configuration_unavailable','origin_not_verified','invalid_provider_response'])('a stale OwnEngine readiness state (%s) is never consulted: a ready owned model admits one fenced claim',async status=>{
 vi.stubEnv('PARIS_REPAIR_ENGINE','openhands');h.candidate=null;h.verified=true;h.readinessProbe.mockResolvedValueOnce({verified:false,status});
 await expectPendingClaim();
 expect(h.probe).toHaveBeenCalledOnce();expect(h.readinessProbe).not.toHaveBeenCalled();
});
it('an OwnEngine checkpoint without the opt-in runs on the owned internal engine',async()=>{
 h.candidate={kind:'openhands-checkpoint'};h.verified=true;
 await expectPendingClaim();
 expect(h.readinessProbe).not.toHaveBeenCalled();expect(h.probe).toHaveBeenCalledOnce();
});
it('a historical OwnEngine checkpoint is admitted on the owned internal engine even with the legacy env value set',async()=>{
 vi.stubEnv('PARIS_REPAIR_ENGINE','openhands');
 h.candidate={kind:'openhands-checkpoint'};h.verified=true;
 await expectPendingClaim();
 expect(h.readinessProbe).not.toHaveBeenCalled();expect(h.probe).toHaveBeenCalledOnce();
});
it('a lost admission claim is never reported as a dispatch',async()=>{
 vi.stubEnv('PARIS_REPAIR_ENGINE','openhands');h.candidate=null;h.verified=true;h.claimWon=false;
 expect(await tickParisCodeRepairs({workflowOwnedDispatch:true})).toEqual({enabled:true,dispatched:0});
 claim.expectNoClaim();
 expect(h.readinessProbe).not.toHaveBeenCalled();
});
it('defaults new repairs to internal engine without an OwnEngine dependency',async()=>{
 h.candidate=null;h.verified=true;vi.stubEnv('PARIS_REPAIR_ENGINE','');
 await expectPendingClaim();
 expect(h.readinessProbe).not.toHaveBeenCalled();expect(h.probe).toHaveBeenCalledOnce();
});
it('unconfigured default fails closed without an owned model and never contacts OwnEngine',async()=>{
 h.candidate=null;vi.stubEnv('PARIS_REPAIR_ENGINE','');
 expect(await tickParisCodeRepairs({workflowOwnedDispatch:true})).toMatchObject({dispatched:0,awaitingProvider:true,reason:'OWNED_MODEL_READINESS_UNVERIFIED'});
 expect(h.readinessProbe).not.toHaveBeenCalled();expect(h.updates).toEqual([]);
});
it('PARIS_REPAIR_ENGINE=internal admits new work on the owned model without contacting OwnEngine',async()=>{
 h.candidate=null;h.verified=true;vi.stubEnv('PARIS_REPAIR_ENGINE','internal');
 await expectPendingClaim();
 expect(h.readinessProbe).not.toHaveBeenCalled();expect(h.probe).toHaveBeenCalledOnce();
 vi.unstubAllEnvs();
});
