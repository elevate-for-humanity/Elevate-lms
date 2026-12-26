import {beforeEach,expect,it,vi} from 'vitest';
const h=vi.hoisted(()=>({repair:null as any,updates:[] as any[],heartbeats:[] as any[],observations:0,mode:'pending',lose:false,enabled:true,role:'super_admin',source:null as any,latest:null as any,build:null as any,terminal:false,reads:[] as any[],taskReconciliations:[] as any[],actionReconciliations:[] as any[]}));
vi.mock('@/lib/control-plane/workflow-repairs',()=>({reconcileWorkflowRepairActions:async(_db:any,repair:any)=>{h.actionReconciliations.push(repair);}}));
vi.mock('@/lib/devstudio/studio-run-reconciler',()=>({reconcileStudioRunFromTask:async(_db:any,task:any)=>{h.taskReconciliations.push(task);}}));
vi.mock('@/lib/ai/runtime/repair-events',()=>({readRecentRepairEvents:async()=>[]}));
vi.mock('@/lib/ai/runtime/repair-reconciliation',()=>({reconcileRecoveredRepairs:async()=>{}}));
vi.mock('@/lib/devstudio/workflow-github-context',()=>({currentWorkflowGitHubToken:()=> 'temporary-test-only'}));
vi.mock('@/lib/devstudio/github-token',()=>({getGitHubHeaders:async()=>({Authorization:'Bearer test-only'})}));
vi.mock('@/lib/devstudio/paris-openhands-adapter',()=>({observeParisOpenHandsRepair:async()=>{
 h.observations++;return h.mode==='ready'?{state:'ready',candidate:{provider:'openhands',branch:{name:'studio/assigned',sha:'b'.repeat(40)},base_sha:'a'.repeat(40)}}:{state:'pending',taskId:'same-task'};
}}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:async()=>({from:(table:string)=>{
 let values:any;const eqs:any[]=[];let statuses:any;let exact=false;let countOnly=false;let ranged=false;
 const result=()=>{
  if(values&&table==='paris_autopilot_policy'){h.heartbeats.push(values);return {data:null,error:null};}
  if(values){h.updates.push({table,values,eqs});return {data:h.lose?null:{id:table==='ai_tasks'?'linked-task':h.repair.id,...values},error:null};}
  if(table==='paris_autopilot_policy')return {data:{enabled:h.enabled,actor_id:'owner'},error:null};
  if(table==='profiles')return {data:{role:h.role},error:null};
  if(table==='ultimate_build_jobs'){
   if(countOnly)return {data:null,count:0,error:null};
   if(ranged)return {data:[],error:null};
   return {data:eqs.some(([key])=>key==='id')?h.source:h.latest,error:null};
  }
  // Website generation supervision is an independent bounded read of failed jobs.
  // These OpenHands retirement scenarios have no failed website-generation jobs.
  if(table==='website_generation_jobs'&&eqs.some(([key,value])=>key==='status'&&value==='failed')){
   if(countOnly&&exact)return {data:null,count:0,error:null};
   if(ranged)return {data:[],error:null};
  }
  if(table==='platform_incidents')return {data:[],error:null};
  if(table==='ultimate_course_builds')return {data:h.build,error:null};
  if(table==='ai_tasks'){h.reads.push({table,eqs});return {data:[{id:'linked-task',status:'running',result_json:{retained:'receipt'},tool_output:{repairId:h.repair.id,historic:'keep'}}],error:null};}
  if(table==='paris_code_repairs'&&exact){
   const data=statuses?.includes(h.repair.status)?[h.repair]:[];
   return {data,count:data.length,error:null};
  }
  if(table==='paris_code_repairs'&&h.terminal&&statuses?.includes('verified')&&statuses?.includes('blocked'))return {data:[h.repair],error:null};
  if(table==='paris_code_repairs')return {data:statuses||eqs.some(([key,value])=>key==='status'&&value==='queued')?[]:[h.repair],error:null};
  throw Error('Unexpected table '+table);
 };
 const q:any={select:(_:unknown,options?:any)=>{exact=options?.count==='exact';countOnly=options?.head===true;return q;},eq:(key:string,value:any)=>{eqs.push([key,value]);return q;},
  or:(value:string)=>{eqs.push(['or',value]);return q;},is:(key:string,value:any)=>{eqs.push([key,value]);return q;},
  in:(_:string,value:any)=>{statuses=value;return q;},order:()=>q,limit:()=>q,range:()=>{ranged=true;return q;},update:(v:any)=>{values=v;return q;},
  maybeSingle:async()=>result(),single:async()=>result(),then:(resolve:any,reject:any)=>Promise.resolve(result()).then(resolve,reject)};
 return q;
}})}));
import {tickParisCodeRepairs} from '@/lib/ai/runtime/code-repair';
beforeEach(()=>{
 h.terminal=false;h.reads=[];h.taskReconciliations=[];h.actionReconciliations=[];h.updates=[];h.heartbeats=[];h.observations=0;h.mode='pending';h.lose=false;h.enabled=true;h.role='super_admin';
 h.repair={id:'11111111-1111-4111-8111-111111111111',actor_id:'owner',status:'blocked',
  error_code:'PARIS_OPENHANDS_WAIT_DEADLINE',attempt_count:1,attempt_history:[],workflow_run_id:12,
  updated_at:'2026-11-10T11:00:00Z',candidate:{kind:'openhands-checkpoint',checkpoint:{taskId:'same-task',runId:12,
   startedAt:Date.now()-60*60_000,dispatchRequested:true}},verification:null};
 const mainSha='a'.repeat(40);
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
  const repository='https://api.github.com/repos/elevate-for-humanity/Elevate-lms';
  if(url===repository+'/git/ref/heads/main')return Response.json({object:{sha:mainSha}});
  if(url===repository+'/actions/runs?branch=main&per_page=100&page=1')return Response.json({workflow_runs:[]});
  if(url===repository+'/git/ref/tags/efh-approved-release-claim-'+mainSha)return new Response(null,{status:404});
  // This historical OpenHands checkpoint predates the release claim writer.
  if(url===repository+'/contents/scripts/gcp/claim-approved-release.mjs?ref='+mainSha)return new Response(null,{status:404});
  if(url===repository+'/actions/runs/12')return Response.json({id:12,path:'.github/workflows/paris-code-repair.yml',
   event:'workflow_dispatch',head_branch:'main',head_sha:mainSha,status:'completed',conclusion:'failure'});
  throw Error('Unexpected GitHub fixture read: '+url);
 }));
});
it.each(['pending','ready'])('signed monitor never contacts retired provider (%s)',async mode=>{
 h.mode=mode;
 await tickParisCodeRepairs({workflowOwnedDispatch:true});
 expect(h.observations).toBe(0);
 expect(h.updates.some(write=>write.values.verification?.openhandsObservation)).toBe(false);
 expect(h.repair.candidate.checkpoint.taskId).toBe('same-task');
});
it('an unsigned background poll cannot supervise or advance an accepted execution',async()=>{
 expect(await tickParisCodeRepairs()).toMatchObject({awaitingWorkflow:true});expect(h.observations).toBe(0);expect(h.updates).toHaveLength(0);
});
it('disabled policy or revoked owner authority cannot resume execution',async()=>{
 h.enabled=false;expect(await tickParisCodeRepairs({workflowOwnedDispatch:true})).toMatchObject({enabled:false});
 h.enabled=true;h.role='student';await expect(tickParisCodeRepairs({workflowOwnedDispatch:true})).rejects.toThrow('OWNER_AUTHORITY_REQUIRED');
 expect(h.observations).toBe(0);
});

it('a paused source build cannot resume a retired provider',async()=>{
 h.repair.source_job_id='source';
 h.source={id:'source',build_id:'build',job_type:'quality',status:'failed',last_error:'LEARNER_RUNTHROUGH_CHECK_FAILED',monitor:{enabled:true}};
 h.latest={id:'source',build_id:'build',status:'failed'};h.build={id:'build',status:'running',profile:{ownerPaused:true}};
 await tickParisCodeRepairs({workflowOwnedDispatch:true});
 expect(h.observations).toBe(0);
});


it('a blocked retired checkpoint closes its exact linked running task as failed without certifying the repair',async()=>{
 h.terminal=true;
 const preserved=JSON.parse(JSON.stringify(h.repair));
 await tickParisCodeRepairs({workflowOwnedDispatch:true});
 const taskWrites=h.updates.filter(write=>write.table==='ai_tasks');
 expect(taskWrites).toHaveLength(1);
 expect(h.reads[0].eqs).toEqual(expect.arrayContaining([['status','running'],['user_id',h.repair.actor_id],['or',`tool_output->>repairId.eq.${h.repair.id},dispatch_recovery->>repair_id.eq.${h.repair.id}`]]));
 expect(taskWrites[0].eqs).toEqual(expect.arrayContaining([['id','linked-task'],['status','running'],['user_id',h.repair.actor_id],['started_at',null],['attempts',null],['execution_token',null]]));
 expect(taskWrites[0].values).toMatchObject({status:'failed',error_message:'PARIS_OPENHANDS_WAIT_DEADLINE',
  result_json:{retained:'receipt',ok:false},tool_output:{historic:'keep',repairId:h.repair.id,status:'failed',release:{verifiedLive:false}}});
 expect(h.repair).toEqual(preserved);
 expect(h.observations).toBe(0);
 expect(h.taskReconciliations).toHaveLength(1);
 expect(h.actionReconciliations).toEqual([h.repair]);
});

it('terminal retirement reconciliation does not complete an uncertified verified repair',async()=>{
 h.terminal=true;h.repair.status='verified';h.repair.candidate=null;
 await tickParisCodeRepairs({workflowOwnedDispatch:true});
 expect(h.updates.filter(write=>write.table==='ai_tasks')).toHaveLength(0);
 expect(h.actionReconciliations).toHaveLength(0);
 expect(h.observations).toBe(0);
});
