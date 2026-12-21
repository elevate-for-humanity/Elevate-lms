import {beforeEach,expect,it,vi} from 'vitest';
const h=vi.hoisted(()=>({row:null as any,updates:[] as any[],validation:'success',branchSha:'b'.repeat(40),infrastructure:false,ownerRole:'admin' as string|null,ownerError:null as any,onOwnedWrite:null as null|(()=>void)}));
vi.mock('server-only',()=>({}));
vi.mock('@/lib/devstudio/github-token',()=>({getGitHubHeaders:async()=>({Authorization:'Bearer test-only'})}));
vi.mock('@/lib/devstudio/github-app-token',()=>({getGitHubAppToken:async()=> 'app-only-fixture'}));
// These tests already replace every staging call with the continuation spy below.
// Keep the planner's provider graph outside the prepare/publish unit boundary.
vi.mock('@/lib/devstudio/paris-code-engineer',()=>({stageParisCodeRepair:vi.fn()}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:async()=>({from:(table:string)=>{
 if(table==='profiles'){
  const profile:any={select:()=>profile,eq:()=>profile,maybeSingle:async()=>({data:h.ownerRole?{role:h.ownerRole}:null,error:h.ownerError})};return profile;
 }
 let values:any;let projection='*';const eqs:any[]=[];
 const result=()=>{
   // A read has no pending update; only a compare-and-swap transition records a
   // write, and it must match the owning run and expected state (eq filters).
   if(values&&h.onOwnedWrite){const hook=h.onOwnedWrite;h.onOwnedWrite=null;hook();}
   if(!eqs.every(([k,v])=>h.row?.[k]===v))return {data:null,error:null};
   if(values){
    expect(values.transition_guard).toMatchObject({id:h.row.id,revision:h.row.ledger_revision,
     from:h.row.status,run:h.row.workflow_run_id??null,kind:'worker'});
    expect(eqs).toEqual(expect.arrayContaining([['id',h.row.id],['workflow_run_id',h.row.workflow_run_id],
     ['status',h.row.status],['ledger_revision',h.row.ledger_revision]]));
    if(h.row.status==='dispatched')expect(values.transition_guard.claim).toBe(values.workflow_run_id);
    h.updates.push(structuredClone(values));
    h.row={...h.row,...values,transition_guard:null,ledger_revision:h.row.ledger_revision+1};
   }
   const data=projection==='*'?h.row:Object.fromEntries(projection.split(',').map(field=>[field,h.row[field]]));
   return {data:structuredClone(data),error:null};
 };
 const q:any={select:(fields='*')=>{projection=fields;return q;},eq:(k:any,v:any)=>{eqs.push([k,v]);return q;},
  is:(k:any,v:any)=>{eqs.push([k,v]);return q;},in:()=>q,update:(v:any)=>{values=v;return q;},
  single:async()=>result(),maybeSingle:async()=>result(),then:(resolve:any)=>Promise.resolve(resolve(result()))};return q;
}})}));
import {publishParisRepair,prepareParisRepair} from '@/lib/ai/runtime/code-repair';
const executionLease=()=>({ledger_revision:0,dispatched_at:new Date(Date.now()-5000).toISOString(),
 worker_lease_until:new Date(Date.now()+60000).toISOString()});
const authorizedRun=()=>({id:7,path:'.github/workflows/paris-code-repair.yml',event:'workflow_dispatch',
 head_branch:'main',status:'in_progress',run_attempt:1,display_title:'PARIS repair repair',created_at:new Date().toISOString()});
beforeEach(()=>{
 h.row={...executionLease(),id:'repair',status:'validating',workflow_run_id:7,candidate:{base_sha:'a'.repeat(40),branch:{name:'studio/task',sha:'b'.repeat(40)}}};h.updates=[];h.validation='success';h.branchSha='b'.repeat(40);h.infrastructure=false;h.onOwnedWrite=null;
 h.ownerRole='admin';h.ownerError=null;vi.unstubAllEnvs();
 vi.stubGlobal('fetch',vi.fn(async(url:string,init:any={})=>{
  if(url.includes('/artifacts?'))return new Response(JSON.stringify({artifacts:[{name:'paris-validated-repair-'+'b'.repeat(40),expired:false}]}));
  if(url.includes('/jobs?'))return new Response(JSON.stringify({jobs:[{name:'validate',status:'completed',conclusion:h.validation}]}));
  if(url.includes('/compare/'))return Response.json({status:'ahead',ahead_by:1,merge_base_commit:{sha:'a'.repeat(40)},
   files:[{filename:h.infrastructure?'.github/workflows/deploy-google-store-runtime.yml':'components/Example.tsx'}]});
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
 h.row={...executionLease(),id:'repair',actor_id:'owner',goal:'Repair current source',status:archived?'patching':'dispatched',
  workflow_run_id:archived?7:null,attempt_count:2,candidate:archived?null:{kind:'planner-checkpoint',checkpoint},
  attempt_history:archived?[{event:'unmodified-planner-generation-rebased',attempt:2,checkpoint}]:[]};
 vi.mocked(fetch).mockResolvedValueOnce(Response.json(authorizedRun()));
 stage.mockImplementationOnce(async(_goal,_id,_owner,continuation)=>{
  expect(continuation?.checkpoint).toBeUndefined();
  expect(continuation?.getRebasedBarredEdits?.(oldBase)?.entries[0]).toMatchObject({key});
  expect(continuation?.getRebasedBarredEdits?.('c'.repeat(40))?.entries[0]).toMatchObject({key,recheckSource:true});
  return Response.json({pending:true,turn:1},{status:202}) as Awaited<ReturnType<typeof engine.stageParisCodeRepair>>;
 });
 try {
  await expect(prepareParisRepair('repair',7)).resolves.toEqual({pending:true,provider:'internal',turn:1});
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
 h.row={...executionLease(),id:'repair',actor_id:'owner',status:'patching',workflow_run_id:7,candidate:null};
 h.ownerRole=role as string|null;h.ownerError=error;
 if(forced)vi.stubEnv('PARIS_REPAIR_ENGINE','internal');
 vi.mocked(fetch).mockResolvedValueOnce(Response.json(authorizedRun()));
 await expect(prepareParisRepair('repair',7)).rejects.toThrow('PARIS_AUTOPILOT_OWNER_AUTHORITY_REQUIRED');
 expect(h.row.status).toBe('blocked');
 expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
});
it('never publishes a failed independent validation',async()=>{
 h.validation='failure';await expect(publishParisRepair('repair',7)).rejects.toThrow('INDEPENDENT_REPAIR_VALIDATION_REQUIRED');
 expect(h.updates).toHaveLength(0);expect(vi.mocked(fetch).mock.calls.some(([,o])=>o?.method==='PATCH')).toBe(false);
});
it('rejects a branch changed after tests and rejects an unrelated workflow authority',async()=>{
 h.branchSha='c'.repeat(40);await expect(publishParisRepair('repair',7)).rejects.toThrow('CHANGED_AFTER_VALIDATION');
 await expect(prepareParisRepair('repair',7)).rejects.toThrow('WORKFLOW_AUTHORITY_REQUIRED');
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

it('does not rebase a publication onto a newer ledger revision or overwrite its receipt',async()=>{
 h.onOwnedWrite=()=>{h.row.ledger_revision=1;h.row.verification={concurrentReceipt:true};};
 await expect(publishParisRepair('repair',7)).rejects.toThrow('PARIS_REPAIR_STATE_OWNERSHIP_LOST');
 expect(h.updates).toHaveLength(0);expect(h.row.ledger_revision).toBe(1);
 expect(h.row.verification).toEqual({concurrentReceipt:true});
});

it.each([undefined,'2000-01-01T00:00:00.000Z'])('rejects a missing or expired execution lease (%s) before claiming a worker',async lease=>{
 h.row={...h.row,status:'dispatched',workflow_run_id:null,worker_lease_until:lease};
 vi.mocked(fetch).mockResolvedValueOnce(Response.json(authorizedRun()));
 await expect(prepareParisRepair('repair',7)).rejects.toThrow('PARIS_LEASE_REQUIRED');
 expect(h.updates).toHaveLength(0);expect(h.row.status).toBe('dispatched');
 expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
});

it.each([{run_attempt:2},{display_title:'PARIS repair another-repair'}])('rejects a nonoriginal or foreign repair run %j',async patch=>{
 h.row={...h.row,status:'dispatched',workflow_run_id:null};
 vi.mocked(fetch).mockResolvedValueOnce(Response.json({...authorizedRun(),...patch}));
 await expect(prepareParisRepair('repair',7)).rejects.toThrow('REPAIR_WORKFLOW_AUTHORITY_REQUIRED');
 expect(h.updates).toHaveLength(0);expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
});

it('rejects a run created before the current dispatch without replacing its owner',async()=>{
 h.row={...h.row,status:'dispatched',workflow_run_id:null};
 vi.mocked(fetch).mockResolvedValueOnce(Response.json({...authorizedRun(),created_at:'2000-01-01T00:00:00.000Z'}));
 await expect(prepareParisRepair('repair',7)).rejects.toThrow('PARIS_STALE_RUN');
 expect(h.updates).toHaveLength(0);expect(h.row.workflow_run_id).toBeNull();
});

it.each([{status:'behind'},{ahead_by:0},{merge_base_commit:{sha:'c'.repeat(40)}},{files:[]}])('rejects incomplete or unrelated publication delta %j',async patch=>{
 const original=vi.mocked(fetch).getMockImplementation()!;
 vi.mocked(fetch).mockImplementation(async(input:any,init:any)=>String(input).includes('/compare/')?
  Response.json({status:'ahead',ahead_by:1,merge_base_commit:{sha:'a'.repeat(40)},files:[{filename:'components/Example.tsx'}],...patch}):original(input,init));
 await expect(publishParisRepair('repair',7)).rejects.toThrow('COMPLETE_REPAIR_FILE_INVENTORY_REQUIRED');
 expect(h.updates).toHaveLength(0);
 expect(vi.mocked(fetch).mock.calls.some(([,init])=>['POST','PATCH'].includes(init?.method??''))).toBe(false);
});
