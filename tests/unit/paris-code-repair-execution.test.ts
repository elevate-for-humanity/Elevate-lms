import {beforeEach,expect,it,vi} from 'vitest';
const h=vi.hoisted(()=>({row:null as any,updates:[] as any[],validation:'success',branchSha:'b'.repeat(40),infrastructure:false,ownerRole:'admin' as string|null,ownerError:null as any,onOwnedWrite:null as null|(()=>void),runCreatedAt:new Date().toISOString()}));
// In-process execution identity (owner order, Dec 26, 2026): repairs run
// under platform in-process run ids (paris_inprocess_runs), never under
// GitHub Actions run ids — verifyParisRepairRun refuses those with
// PARIS_OLD_HANDOFF_RETIRED. Prepare tests therefore claim under an
// in-process id; the publish tests keep the historical workflow id 7,
// whose jobs/artifacts the fetch stub below still models.
const IN_PROCESS_RUN=9000000000007;
vi.mock('server-only',()=>({}));
vi.mock('@/lib/devstudio/github-token',()=>({getGitHubHeaders:async()=>({Authorization:'Bearer test-only'})}));
vi.mock('@/lib/devstudio/github-app-token',()=>({getGitHubAppToken:async()=> 'app-only-fixture'}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:async()=>({from:(table:string)=>{
 if(table==='paris_inprocess_runs'){
  const runRow={run_id:IN_PROCESS_RUN,repair_id:'repair',status:'in_progress',created_at:h.runCreatedAt};
  const rq:any={select:()=>rq,eq:()=>rq,maybeSingle:async()=>({data:runRow,error:null}),single:async()=>({data:runRow,error:null})};return rq;
 }
 if(table==='profiles'){
  const profile:any={select:()=>profile,eq:()=>profile,maybeSingle:async()=>({data:h.ownerRole?{role:h.ownerRole}:null,error:h.ownerError})};return profile;
 }
 let values:any;let projection='*';const eqs:any[]=[];
 const q:any={select:(fields='*')=>{projection=fields;return q;},eq:(k:any,v:any)=>{eqs.push([k,v]);return q;},is:(k:any,v:any)=>{eqs.push([k,v]);return q;},in:()=>q,update:(v:any)=>{values=v;return q;},single:async()=>({data:h.row,error:null}),
  maybeSingle:async()=>{
   // A read has no pending update; only a compare-and-swap transition records a
   // write, and it must match the owning run and expected state (eq filters).
   if(!values)return {data:h.row,error:null};
   if(h.onOwnedWrite){const hook=h.onOwnedWrite;h.onOwnedWrite=null;hook();}
   if(!eqs.every(([k,v])=>h.row?.[k]===v))return {data:null,error:null};
   h.updates.push(values);h.row={...h.row,...values};
   // The production guard bumps ledger_revision on every accepted guarded
   // write; model that so revision readbacks see the next revision.
   if(values.transition_guard)h.row.ledger_revision=(h.row.ledger_revision??0)+1;
   values=undefined;eqs.length=0;
   return {data:projection==='*'?h.row:{id:h.row.id,ledger_revision:h.row.ledger_revision},error:null};
  },
  then:(resolve:any)=>{if(values)h.updates.push(values);return Promise.resolve(resolve({data:h.row,error:null}));}};return q;
}})}));
import {publishParisRepair,prepareParisRepair,settleParisDriveError} from '@/lib/ai/runtime/code-repair';
beforeEach(()=>{
 h.row={id:'repair',status:'validating',workflow_run_id:7,ledger_revision:3,worker_lease_until:new Date(Date.now()+3600_000).toISOString(),candidate:{base_sha:'a'.repeat(40),branch:{name:'studio/task',sha:'b'.repeat(40)}}};h.updates=[];h.validation='success';h.branchSha='b'.repeat(40);h.infrastructure=false;h.onOwnedWrite=null;
 h.ownerRole='admin';h.ownerError=null;h.runCreatedAt=new Date().toISOString();vi.unstubAllEnvs();
 vi.stubGlobal('fetch',vi.fn(async(url:string,init:any={})=>{
  if(url.includes('/artifacts?'))return new Response(JSON.stringify({artifacts:[{name:'paris-validated-repair-'+'b'.repeat(40),expired:false}]}));
  if(url.includes('/jobs?'))return new Response(JSON.stringify({jobs:[{name:'validate',status:'completed',conclusion:h.validation}]}));
  if(url.includes('/compare/'))return Response.json({status:'ahead',ahead_by:1,merge_base_commit:{sha:'a'.repeat(40)},files:[{filename:h.infrastructure?'.github/workflows/deploy-google-store-runtime.yml':'components/Example.tsx'}]});
  if(url.includes('/pulls?'))return Response.json([]);
  if(url.endsWith('/pulls'))return Response.json({number:12,node_id:'PR_12',state:'open',html_url:'https://github.com/example/pull/12'});
  if(url.endsWith('/graphql'))return Response.json({data:{enablePullRequestAutoMerge:{pullRequest:{number:12}}}});
  if(url.includes('/git/ref/heads/studio'))return new Response(JSON.stringify({object:{sha:h.branchSha}}));
  if(url.includes('/git/ref/heads/main'))return new Response(JSON.stringify({object:{sha:'a'.repeat(40)}}));
  if(url.includes('/git/refs/heads/main'))return new Response(JSON.stringify({object:{sha:JSON.parse(init.body).sha}}));
  if(url.endsWith('/dispatches'))return new Response(null,{status:204});
  if(url.endsWith('/actions/runs/7'))return new Response(JSON.stringify({path:'.github/workflows/other.yml',event:'workflow_dispatch',head_branch:'main'}));
  throw Error('Unexpected HTTP '+url);
 }));
});
it.each([false,true])('recovers archived zero-write edits under the authenticated new base (archive already saved: %s)',async archived=>{
 const engine=await import('@/lib/devstudio/paris-code-engineer');
 const stage=vi.spyOn(engine,'stageParisCodeRepair');
 const oldBase=h.branchSha;
 const key='replace:'+JSON.stringify(['lib/example.ts','const value = 1;']);
 const checkpoint={branch:'studio/task',baseSha:oldBase,headSha:oldBase,nextTurn:14,writes:0,commits:[],changedFiles:[],editHistory:[key,key]};
 h.row={id:'repair',actor_id:'owner',goal:'Repair current source',status:archived?'patching':'dispatched',
  // A fresh dispatch carries no run id yet (the prepare claim assigns it)
  // and holds a live execution lease; a continuation is already claimed.
  // The claim that created this attempt recorded its in-process run id in
  // verification, which is how the run is recognized as the owner.
  workflow_run_id:archived?IN_PROCESS_RUN:null,attempt_count:2,ledger_revision:3,
  verification:{inProcessRunId:IN_PROCESS_RUN},
  dispatched_at:new Date(Date.now()-60_000).toISOString(),worker_lease_until:new Date(Date.now()+3600_000).toISOString(),
  candidate:archived?null:{kind:'planner-checkpoint',checkpoint},
  attempt_history:archived?[{event:'unmodified-planner-generation-rebased',attempt:2,checkpoint}]:[]};
 stage.mockImplementationOnce(async(_goal,_id,_owner,continuation)=>{
  expect(continuation?.checkpoint).toBeUndefined();
  expect(continuation?.getRebasedBarredEdits?.(oldBase)?.entries[0]).toMatchObject({key});
  expect(continuation?.getRebasedBarredEdits?.('c'.repeat(40))?.entries[0]).toMatchObject({key,recheckSource:true});
  return Response.json({pending:true,turn:1},{status:202}) as Awaited<ReturnType<typeof engine.stageParisCodeRepair>>;
 });
 try {
  await expect(prepareParisRepair('repair',IN_PROCESS_RUN)).resolves.toEqual({pending:true,provider:'internal',turn:1});
  expect(stage).toHaveBeenCalledTimes(1);
  expect(h.row.attempt_history).toHaveLength(1);
 } finally {stage.mockRestore();}
});
it.each([
 ['demoted owner','student',null,false],
 ['missing owner',null,null,false],
 ['unreadable owner','admin',{message:'database unavailable'},false],
 ['forced internal with demoted owner','student',null,true],
])('blocks %s before engine selection or repository writes',async(_name,role,error,forced)=>{
 h.row={id:'repair',actor_id:'owner',status:'patching',workflow_run_id:IN_PROCESS_RUN,candidate:null,ledger_revision:3,
  verification:{inProcessRunId:IN_PROCESS_RUN},
  dispatched_at:new Date(Date.now()-60_000).toISOString(),worker_lease_until:new Date(Date.now()+3600_000).toISOString()};
 h.ownerRole=role as string|null;h.ownerError=error;
 if(forced)vi.stubEnv('PARIS_REPAIR_ENGINE','internal');
 await expect(prepareParisRepair('repair',IN_PROCESS_RUN)).rejects.toThrow('PARIS_AUTOPILOT_OWNER_AUTHORITY_REQUIRED');
 expect(h.row.status).toBe('blocked');
 // The in-process run is verified against the platform run ledger, not
 // the GitHub API: no HTTP call happens before the owner check fires.
 expect(vi.mocked(fetch)).toHaveBeenCalledTimes(0);
});
it('does not stale a run continuing its own claimed repair when admission stamped dispatched_at after the run was created',async()=>{
 const engine=await import('@/lib/devstudio/paris-code-engineer');
 const stage=vi.spyOn(engine,'stageParisCodeRepair');
 // Owner-directed admission: the run was created first, the row's
 // dispatched_at was stamped minutes later when this run's first
 // prepare call landed, and the claim bound the row to this run.
 // A follow-up call from the same run must be recognized by the
 // claim binding, not misread as a superseded run.
 h.row={id:'repair',actor_id:'owner',goal:'Repair current source',status:'patching',
  workflow_run_id:IN_PROCESS_RUN,attempt_count:1,ledger_revision:3,candidate:null,attempt_history:[],
  verification:{inProcessRunId:IN_PROCESS_RUN},
  dispatched_at:new Date().toISOString(),worker_lease_until:new Date(Date.now()+3600_000).toISOString()};
 h.runCreatedAt=new Date(Date.now()-600_000).toISOString();
 stage.mockImplementationOnce(async()=>Response.json({pending:true,turn:2},{status:202}) as Awaited<ReturnType<typeof engine.stageParisCodeRepair>>);
 try {
  await expect(prepareParisRepair('repair',IN_PROCESS_RUN)).resolves.toEqual({pending:true,provider:'internal',turn:2});
 } finally {stage.mockRestore();}
});
it('still stales a run superseded by a newer dispatch it does not own',async()=>{
 // The row is claimed by a different in-process run: the claim binding
 // names that run, so this run is recognized as superseded.
 h.row={id:'repair',actor_id:'owner',goal:'Repair current source',status:'patching',
  workflow_run_id:IN_PROCESS_RUN+1,attempt_count:1,ledger_revision:3,candidate:null,attempt_history:[],
  verification:{inProcessRunId:IN_PROCESS_RUN+1},
  dispatched_at:new Date().toISOString(),worker_lease_until:new Date(Date.now()+3600_000).toISOString()};
 await expect(prepareParisRepair('repair',IN_PROCESS_RUN)).rejects.toThrow('PARIS_STALE_RUN');
});
it('refuses a GitHub Actions run id outright — the old handoff is retired',async()=>{
 await expect(prepareParisRepair('repair',7)).rejects.toThrow('PARIS_OLD_HANDOFF_RETIRED');
 expect(h.updates).toHaveLength(0);
});
it('defers instead of failing when the staging probe finds the owned model temporarily unavailable',async()=>{
 const engine=await import('@/lib/devstudio/paris-code-engineer');
 const stage=vi.spyOn(engine,'stageParisCodeRepair');
 h.row={id:'repair',actor_id:'owner',goal:'Repair current source',status:'patching',
  workflow_run_id:IN_PROCESS_RUN,attempt_count:1,ledger_revision:3,candidate:null,attempt_history:[],
  verification:{inProcessRunId:IN_PROCESS_RUN},
  dispatched_at:new Date(Date.now()-60_000).toISOString(),worker_lease_until:new Date(Date.now()+3600_000).toISOString()};
 stage.mockImplementationOnce(async()=>new Response(JSON.stringify({error:'OWNED_MODEL_TEMPORARILY_UNAVAILABLE:request_failed'}),{status:503}) as Awaited<ReturnType<typeof engine.stageParisCodeRepair>>);
 try {
  await expect(prepareParisRepair('repair',IN_PROCESS_RUN)).rejects.toThrow('PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE');
  // Busy is not dead: no failure was recorded and the row was not blocked.
  expect(h.row.status).toBe('patching');
  expect(h.updates.some((u:any)=>u?.status==='blocked')).toBe(false);
 } finally {stage.mockRestore();}
});
it('still fails loudly when the owned model is not ready for a non-transient reason',async()=>{
 const engine=await import('@/lib/devstudio/paris-code-engineer');
 const stage=vi.spyOn(engine,'stageParisCodeRepair');
 h.row={id:'repair',actor_id:'owner',goal:'Repair current source',status:'patching',
  workflow_run_id:IN_PROCESS_RUN,attempt_count:1,ledger_revision:3,candidate:null,attempt_history:[],
  verification:{inProcessRunId:IN_PROCESS_RUN},
  dispatched_at:new Date(Date.now()-60_000).toISOString(),worker_lease_until:new Date(Date.now()+3600_000).toISOString()};
 stage.mockImplementationOnce(async()=>new Response(JSON.stringify({error:'OWNED_MODEL_NOT_READY:authentication_failed'}),{status:503}) as Awaited<ReturnType<typeof engine.stageParisCodeRepair>>);
 try {
  await expect(prepareParisRepair('repair',IN_PROCESS_RUN)).rejects.toThrow('PARIS_PATCH_FAILED: OWNED_MODEL_NOT_READY:authentication_failed');
  expect(h.row.status).toBe('blocked');
 } finally {stage.mockRestore();}
});
it('never publishes a failed independent validation',async()=>{
 h.validation='failure';await expect(publishParisRepair('repair',7)).rejects.toThrow('INDEPENDENT_REPAIR_VALIDATION_REQUIRED');
 expect(h.updates).toHaveLength(0);expect(vi.mocked(fetch).mock.calls.some(([,o])=>o?.method==='PATCH')).toBe(false);
});
it('rejects a branch changed after tests and rejects an unrelated workflow authority',async()=>{
 h.branchSha='c'.repeat(40);await expect(publishParisRepair('repair',7)).rejects.toThrow('CHANGED_AFTER_VALIDATION');
 await expect(prepareParisRepair('repair',7)).rejects.toThrow('PARIS_OLD_HANDOFF_RETIRED');
 expect(h.updates).toHaveLength(0);
});
it('submits only the validated SHA through a protected PR and keeps deployment pending',async()=>{
 const result=await publishParisRepair('repair',7);expect(result.verifiedLive).toBe(false);
 const writes=vi.mocked(fetch).mock.calls.filter(([,o])=>o?.method==='PATCH');
 expect(writes).toHaveLength(0);
 expect(result).toMatchObject({status:'awaiting-protected-merge',pullRequest:{headSha:'b'.repeat(40)}});
 expect(h.updates).toContainEqual(expect.objectContaining({verification:expect.objectContaining({protectedMerge:true,infrastructureRepair:false})}));
 expect(vi.mocked(fetch).mock.calls.filter(([u])=>String(u).endsWith('/dispatches'))).toEqual([]);
});
it('submits workflow corrections through an App-authenticated PR and waits for protected review',async()=>{
 h.infrastructure=true;
 expect(await publishParisRepair('repair',7)).toMatchObject({status:'awaiting-protected-merge',verifiedLive:false,pullRequest:{number:12}});
 expect(h.updates).toContainEqual(expect.objectContaining({verification:expect.objectContaining({infrastructureRepair:true,pullRequest:expect.objectContaining({headSha:'b'.repeat(40)})})}));
 const calls=vi.mocked(fetch).mock.calls;
 expect(calls.some(([,init])=>init?.method==='PATCH')).toBe(false);
 expect(calls.some(([url])=>String(url).endsWith('/dispatches'))).toBe(false);
 expect(calls.find(([url])=>String(url).endsWith('/pulls'))?.[1]?.headers).toMatchObject({Authorization:'Bearer app-only-fixture'});
 expect(calls.filter(([url])=>String(url).endsWith('/graphql'))).toEqual([]);
});
it('a stale repair state or another workflow run cannot publish',async()=>{
 await expect(publishParisRepair('repair',8)).rejects.toThrow('STATE_MISMATCH');
 h.row.status='blocked';await expect(publishParisRepair('repair',7)).rejects.toThrow('STATE_MISMATCH');
 expect(vi.mocked(fetch)).not.toHaveBeenCalled();
});
it('binds the protected PR to the independently validated immutable source',async()=>{
 await publishParisRepair('repair',7);
 const publication=vi.mocked(fetch).mock.calls.find(([url])=>String(url).endsWith('/pulls'));
 expect(JSON.parse(String(publication?.[1]?.body))).toMatchObject({base:'main',head:'studio/task'});
 expect(h.updates).toContainEqual(expect.objectContaining({verification:expect.objectContaining({pullRequest:expect.objectContaining({number:12,headSha:'b'.repeat(40)})})}));
});
it('a rejected PR creation cannot be reported as a published or deployed repair',async()=>{
 const original=vi.mocked(fetch).getMockImplementation()!;
 vi.mocked(fetch).mockImplementation(async(input:any,init:any)=>String(input).endsWith('/pulls')&&init?.method==='POST'?new Response(null,{status:403}):original(input,init));
 await expect(publishParisRepair('repair',7)).rejects.toThrow('PARIS_INFRASTRUCTURE_GITHUB_HTTP_403');
 expect(h.updates.some(value=>value.release_sha||value.status==='verified')).toBe(false);
 expect(h.updates).toHaveLength(0);
 expect(vi.mocked(fetch).mock.calls.some(([url])=>String(url).endsWith('/dispatches'))).toBe(false);
});

it('does not persist a publication receipt when a concurrent repair supersedes its workflow',async()=>{
 h.onOwnedWrite=()=>{h.row.status='blocked';};
 await expect(publishParisRepair('repair',7)).rejects.toThrow('PARIS_REPAIR_STATE_OWNERSHIP_LOST');
 expect(h.updates).toHaveLength(0);
 expect(h.row.status).toBe('blocked');
 expect(vi.mocked(fetch).mock.calls.some(([,init])=>init?.method==='PATCH')).toBe(false);
});
// Drive-error settlement (Dec 30, 2026): an errored drive releases
// the concurrency slot in the same tick. These drive-error codes are
// the two observed holding the slot in production — the candidate
// drift code and the immutable-owner code.
it.each(['REPAIR_CANDIDATE_CHANGED_AFTER_VALIDATION','PARIS_IMMUTABLE_OWNER'])(
 'settles a drive that errored %s to blocked with a driveError receipt',async errorCode=>{
 h.row={id:'repair',status:'validating',workflow_run_id:IN_PROCESS_RUN,ledger_revision:3,
  release_sha:null,verification:{validation:{status:'passed'}},candidate:null,attempt_history:[]};
 await expect(settleParisDriveError({repairId:'repair',runId:IN_PROCESS_RUN,errorCode})).resolves.toBe('blocked');
 expect(h.row.status).toBe('blocked');
 expect(h.row.error_code).toBe(errorCode);
 expect(h.row.verification.driveError).toMatchObject({code:errorCode,runId:IN_PROCESS_RUN});
 // The settle payload never carries the guard's immutable fields.
 const settleWrite=h.updates.find((value:any)=>value.status==='blocked');
 expect(settleWrite).toBeTruthy();
 expect(settleWrite).not.toHaveProperty('worker_lease_until');
 expect(settleWrite).not.toHaveProperty('actor_id');
});
it('does not settle a row rebound to a different run',async()=>{
 h.row={id:'repair',status:'validating',workflow_run_id:9000000000099,ledger_revision:3,
  release_sha:null,verification:{},candidate:null,attempt_history:[]};
 await expect(settleParisDriveError({repairId:'repair',runId:IN_PROCESS_RUN,errorCode:'PARIS_IMMUTABLE_OWNER'})).resolves.toBe('noop');
 expect(h.updates).toHaveLength(0);
 expect(h.row.status).toBe('validating');
});
it('does not settle a row that already carries a release',async()=>{
 h.row={id:'repair',status:'validating',workflow_run_id:IN_PROCESS_RUN,ledger_revision:3,
  release_sha:'c'.repeat(40),verification:{},candidate:null,attempt_history:[]};
 await expect(settleParisDriveError({repairId:'repair',runId:IN_PROCESS_RUN,errorCode:'PARIS_IMMUTABLE_OWNER'})).resolves.toBe('noop');
 expect(h.updates).toHaveLength(0);
});
