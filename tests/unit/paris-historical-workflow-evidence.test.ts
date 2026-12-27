// @vitest-environment node
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const h=vi.hoisted(()=>({actions:[] as any[],ancestry:'ahead',branch:'main',failed:true,logReads:0,logText:'',prompts:[] as any[]}));
vi.mock('server-only',()=>({}));
vi.mock('@/lib/logger',()=>({logger:{error:vi.fn(),warn:vi.fn(),info:vi.fn()}}));
vi.mock('@/lib/secrets',()=>({hydrateProcessEnv:async()=>{}}));
vi.mock('@/lib/devstudio/github-token',()=>({getGitHubHeaders:async()=>({Authorization:'Bearer fixture'}),getGitHubToken:async()=>'fixture-token',verifyGitHubBranchAuthority:async()=>{},githubApiErrorMessage:()=> 'fixture error'}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:async()=>({from:()=>{const q:any={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:{role:'admin'},error:null})};return q;}})}));
vi.mock('@/lib/ai/paid-inference-gateway',()=>({paidArtifactFingerprint:()=> 'fixture',reservePaidInference:vi.fn(),executePaidInference:async({dispatch}:any)=>({decision:'approved',value:await dispatch()}),usageFromChatResult:(value:any)=>{const usage=value?.usage;if(!usage)return null;const inputUnits=Number(usage.promptTokens);const outputUnits=Number(usage.completionTokens);return Number.isFinite(inputUnits)&&Number.isFinite(outputUnits)?{provider:typeof value?.provider==='string'?value.provider:null,model:typeof value?.model==='string'?value.model:null,inputUnits,outputUnits}:null;},recordProviderUsage:async()=>false}));
vi.mock('@/lib/ai/ai-service',()=>({aiChat:async(options:any)=>{h.prompts.push(options);return {provider:'openai',content:JSON.stringify(h.actions.shift())};}}));
import {stageParisCodeRepair} from '@/lib/devstudio/paris-code-engineer';
beforeEach(()=>{
 h.ancestry='ahead';h.branch='main';h.failed=true;h.logReads=0;h.logText='##[error]missing module: fixture-module';h.prompts=[];
 // The third action answers the completion contract's corrective turn: the
 // first zero-write 'complete' earns one corrective turn instead of settling,
 // and the planner's repeated completion — now stating why no change is
 // proposed — settles under PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE with the
 // historical evidence observations preserved in the settle response.
 h.actions=[{type:'workflow_log',runId:123,jobId:456},{type:'complete',summary:'Inspect current source next.'},{type:'complete',summary:'Historical evidence recorded; no current-source change is proposed.'}];
 vi.stubEnv('AI_PROVIDER','openai');
 vi.stubGlobal('fetch',vi.fn(async(input:string,init:RequestInit={})=>{
  const p=new URL(input).pathname;
  if(p.includes('/git/ref/heads/'))return Response.json({object:{sha:'a'.repeat(40)}});
  if(p.endsWith('/git/refs')&&init.method==='POST')return Response.json({ref:'refs/heads/studio/fixture'},{status:201});
  if(p.endsWith('/actions/runs/123'))return Response.json({head_branch:h.branch,head_sha:'b'.repeat(40),status:'completed',conclusion:h.failed?'failure':'success'});
  if(p.includes('/compare/'))return Response.json({status:h.ancestry});
  if(p.endsWith('/actions/runs/123/jobs'))return Response.json({total_count:1,jobs:[{id:456,run_id:123,name:'Build',conclusion:'failure'}]});
  if(p.endsWith('/actions/jobs/456/logs')){h.logReads++;return new Response(h.logText);}
  if(p.includes('/git/trees/'))return Response.json({tree:[
    {type:'blob',path:'apps/lms/app/(learner)/courses/[courseId]/page.tsx'},
    {type:'blob',path:'scripts/qa/portal-acceptance-concurrency.test.mjs'},
    {type:'blob',path:'lib/notifications/email.ts'},
  ]});
  throw Error('Unexpected test request '+p);
 }));
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
it('reads a failed ancestor log as historical evidence without creating a patch or authorizing publication',async()=>{
 const response=await stageParisCodeRepair('Inspect run 123','repair','owner');
 const body=await response.json();
 expect(h.logReads).toBe(1);expect(response.status).toBe(422);
 expect(body.error).toBe('PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE: Historical evidence recorded; no current-source change is proposed.');
 expect(JSON.stringify(body.observations)).toContain('HISTORICAL_WORKFLOW_LOG');
 expect(JSON.stringify(body.observations)).toContain('verify current source');
 expect(body.changed_files).toEqual([]);
});
it.each([{ancestry:'diverged'},{branch:'unrelated'},{failed:false}])('rejects unrelated or successful historical evidence: %j',async(change)=>{
 Object.assign(h,change);await stageParisCodeRepair('Inspect run 123','repair','owner');expect(h.logReads).toBe(0);
});

it('persists only allowed exact workflow source hints and flags protected diagnostics',async()=>{
 h.logText="location: '/home/runner/work/Elevate-lms/Elevate-lms/scripts/qa/portal-acceptance-concurrency.test.mjs:146:1'\n##[error] apps/lms/app/(learner)/courses/[courseId]/page.tsx:42:7";
 const response=await stageParisCodeRepair('Inspect run 123','repair','owner');
 expect(response.status).toBe(422);
 const inputs=h.prompts.map(prompt=>JSON.parse(prompt.messages[1].content));
 const next=inputs.find(input=>input.discoveredFiles?.includes('apps/lms/app/(learner)/courses/[courseId]/page.tsx'));
 expect(next).toBeDefined();
 expect(next.discoveredFiles).not.toContain('scripts/qa/portal-acceptance-concurrency.test.mjs');
 expect(next.discoveredFiles).not.toContain('lib/notifications/email.ts');
 expect(JSON.stringify((await response.json()).observations)).toContain('WORKFLOW_PROTECTED_SOURCE');
});

it('stops after one malformed-action correction without erasing the original failure', async () => {
  h.actions = [h.actions[0], { type:'unsupported' }, { type:'unsupported' }];
  const response = await stageParisCodeRepair('Inspect run 123','repair','owner');
  const body = await response.json();
  expect(response.status).toBe(422);
  expect(body.error).toBe('PARIS_PLANNER_REPEATED_INVALID_ACTION');
  expect(h.prompts).toHaveLength(3);
  expect(body.changed_files).toEqual([]);
  expect(JSON.stringify(body.observations)).toContain('HISTORICAL_WORKFLOW_LOG');
});
