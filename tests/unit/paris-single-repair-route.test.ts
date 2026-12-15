import {beforeEach,expect,it,vi} from 'vitest';
import {NextRequest,NextResponse} from 'next/server';
const h=vi.hoisted(()=>({auth:vi.fn(),authorize:vi.fn(),review:vi.fn(),revoke:vi.fn(),prepare:vi.fn(),publish:vi.fn(),tick:vi.fn(),observe:vi.fn(),failure:vi.fn(),
 identity:null as any,repair:'11111111-1111-4111-8111-111111111111',actor:'22222222-2222-4222-8222-222222222222',
 admission:'33333333-3333-4333-8333-333333333333',nonce:'44444444-4444-4444-8444-444444444444',rowRepair:''}));
vi.mock('@/lib/devstudio/api-auth',()=>({apiRequireDevStudio:h.auth}));
vi.mock('@/lib/api/withRateLimit',()=>({applyRateLimit:async()=>null}));
vi.mock('@/lib/ai/runtime/code-repair',()=>({authorizeParisSingleRepair:h.authorize,readParisSingleRepairReview:h.review,
 prepareParisRepair:h.prepare,publishParisRepair:h.publish,tickParisCodeRepairs:h.tick,observeParisSingleRepairDispatch:h.observe,reportParisRepairFailure:h.failure}));
vi.mock('@/lib/ai/runtime/single-repair-admission.mjs',()=>({revokeSingleRepair:h.revoke}));
vi.mock('@/lib/paris-workflow-identity',()=>({authorizeParisWorkflow:async()=>true,authorizeParisDeploymentAppDiagnostic:async()=>false,
 readParisRepairWorkflow:async()=>h.identity}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:async()=>({from:()=>{const q:any={select:()=>q,eq:()=>q,
 maybeSingle:async()=>({data:{repair_id:h.rowRepair},error:null})};return q;}})}));
import {POST as ownerPost,GET as ownerGet} from '@/apps/admin/app/api/admin/dev-studio/repairs/[id]/admission/route';
import {POST as workflowPost} from '@/apps/admin/app/api/cron/paris-code-repair/route';
const context=()=>({params:Promise.resolve({id:h.repair})});
const ownerRequest=(body:any)=>new NextRequest('https://admin.fixture.invalid/api/admin/dev-studio/repairs/'+h.repair+'/admission',
 {method:'POST',body:JSON.stringify(body)});
const grantBody=()=>({action:'authorize',requestId:h.admission,expectedRevision:19,expectedAttempt:1,expectedMainSha:'a'.repeat(40),expiresAt:new Date(Date.now()+30*60_000).toISOString()});
const workflowRequest=(body:any)=>new NextRequest('https://admin.fixture.invalid/api/cron/paris-code-repair',
 {method:'POST',headers:{authorization:'Bearer fixture-signed','x-paris-github-token':'isolated-workflow-job-token'},body:JSON.stringify(body)});
beforeEach(()=>{
 vi.clearAllMocks();h.rowRepair=h.repair;
 h.auth.mockResolvedValue({id:h.actor,effectiveRoles:['super_admin']});
 h.authorize.mockResolvedValue({id:h.admission,repair_id:h.repair,state:'approved',expected_main_sha:'a'.repeat(40),expires_at:'2026-12-15T23:00:00Z'});
 h.review.mockResolvedValue({repair:{id:h.repair},globalAdmissionsEnabled:false});
 h.revoke.mockResolvedValue({id:h.admission,repair_id:h.repair,state:'active',revoked_at:'now',closed_at:null});
 h.prepare.mockResolvedValue({pending:true,phase:'admission-binding',provider:'internal'});
 h.tick.mockResolvedValue({enabled:false,dispatched:0});h.failure.mockResolvedValue({recorded:true});
 h.observe.mockResolvedValue({workerBound:false,retryAuthorized:false});
 h.identity={runId:71,runAttempt:1,sha:'a'.repeat(40),event:'workflow_dispatch'};
});

it('uses authenticated ownership and the URL repair; body actors cannot grant authority',async()=>{
 const body={...grantBody(),actorId:'forged',reviewerId:'forged',repairId:'foreign',enabled:true};
 expect((await ownerPost(ownerRequest(body),context())).status).toBe(200);
 expect(h.authorize).toHaveBeenCalledExactlyOnceWith({requestId:h.admission,repairId:h.repair,reviewerId:h.actor,
  expectedRevision:19,expectedAttempt:1,expiresAt:body.expiresAt,expectedMainSha:'a'.repeat(40)});
 expect(h.tick).not.toHaveBeenCalled();expect(h.prepare).not.toHaveBeenCalled();
});
it.each(['denied','student'])('requires current Dev Studio permission (%s)',async mode=>{
 h.auth.mockResolvedValue(mode==='denied'?{error:NextResponse.json({error:'Unauthorized'},{status:401})}:{id:h.actor,effectiveRoles:['student']});
 expect((await ownerPost(ownerRequest(grantBody()),context())).status).toBe(mode==='denied'?401:403);
 expect(h.authorize).not.toHaveBeenCalled();
});
it.each([{requestId:'bad'},{expectedRevision:-1},{expectedAttempt:1.5},{expiresAt:'invalid'},{expectedMainSha:'main'}])('refuses incomplete review fields %j',async invalid=>{
 expect((await ownerPost(ownerRequest({...grantBody(),...invalid}),context())).status).toBe(400);
 expect(h.authorize).not.toHaveBeenCalled();
});
it('returns review evidence with no-store and no mutation',async()=>{
 const response=await ownerGet(new NextRequest('https://admin.fixture.invalid'),context());
 expect(response.status).toBe(200);expect(response.headers.get('Cache-Control')).toBe('no-store');
 expect(h.review).toHaveBeenCalledWith(h.repair,h.actor);expect(h.authorize).not.toHaveBeenCalled();
});
it('cannot revoke another repair through a forged path binding',async()=>{
 h.rowRepair='99999999-9999-4999-8999-999999999999';
 const log=vi.spyOn(console,'error').mockImplementation(()=>{});
 try{expect((await ownerPost(ownerRequest({action:'revoke',admissionId:h.admission}),context())).status).toBe(403);}
 finally{log.mockRestore();}
 expect(h.revoke).not.toHaveBeenCalled();
});
it('revokes the exact receipt while retaining an active reservation',async()=>{
 const response=await ownerPost(ownerRequest({action:'revoke',admissionId:h.admission}),context());
 expect(await response.json()).toMatchObject({id:h.admission,reservationHeld:true});
 expect(h.revoke.mock.calls[0][1]).toEqual({admissionId:h.admission,reviewerId:h.actor});
});
it('derives worker attempt and SHA from the signed identity, never JSON fields',async()=>{
 const response=await workflowPost(workflowRequest({phase:'prepare',repairId:h.repair,runId:71,runAttempt:99,sha:'forged',admissionId:h.admission,dispatchNonce:h.nonce}));
 expect(response.status).toBe(200);
 expect(h.prepare).toHaveBeenCalledExactlyOnceWith(h.repair,71,{runId:71,runAttempt:1,sha:'a'.repeat(40),event:'workflow_dispatch',admissionId:h.admission,dispatchNonce:h.nonce});
});
it.each([{runId:72},{identity:null},{identity:{runId:71,runAttempt:1,sha:'a'.repeat(40),event:'push'}}])('rejects another or non-worker signed identity %j',async change=>{
 if('identity'in change)h.identity=change.identity;
 const response=await workflowPost(workflowRequest({phase:'prepare',repairId:h.repair,runId:'runId'in change?change.runId:71}));
 expect(response.status).toBe(401);expect(h.prepare).not.toHaveBeenCalled();
});
it('rejects a partial scope tuple before any controller call',async()=>{
 const response=await workflowPost(workflowRequest({phase:'prepare',repairId:h.repair,runId:71,admissionId:h.admission}));
 expect(response.status).toBe(400);expect(h.prepare).not.toHaveBeenCalled();
});
it('passes exact signed monitor identity without taking a repair scope from a client flag',async()=>{
 expect((await workflowPost(workflowRequest({phase:'tick',repairId:'foreign',scope:'single-repair'}))).status).toBe(200);
 expect(h.tick).toHaveBeenCalledExactlyOnceWith({workflowOwnedDispatch:true,workflowIdentity:h.identity});
});
it('observes the exact durable nonce without authorizing another dispatch',async()=>{
 expect((await workflowPost(workflowRequest({phase:'dispatch-observe',repairId:h.repair,admissionId:h.admission,dispatchNonce:h.nonce}))).status).toBe(200);
 expect(h.observe).toHaveBeenCalledExactlyOnceWith(h.repair,h.admission,h.nonce);
 expect(h.tick).not.toHaveBeenCalled();expect(h.prepare).not.toHaveBeenCalled();
});
