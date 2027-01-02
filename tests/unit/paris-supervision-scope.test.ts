import {beforeEach,expect,it,vi} from 'vitest';
import {NextRequest} from 'next/server';
const h=vi.hoisted(()=>({queries:[] as any[],denied:false,receipts:[] as any[],queued:0,countError:false,truncate:false}));
vi.mock('@/lib/admin/guards',()=>({apiRequireAdmin:async()=>h.denied?{error:new Response(null,{status:403})}:{}}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:async()=>({from:(table:string)=>{
 const query={table,filters:[] as any[]};h.queries.push(query);
 const data=table==='ultimate_build_jobs'?[{id:'selected-job'}]:table==='paris_autopilot_policy'?{enabled:true,max_daily_repairs:3}:[];
 let head=false;
 const q:any={select:(_fields:any,options:any)=>{head=options?.head===true;return q;},eq:(...args:any[])=>{query.filters.push(args);return q;},in:(...args:any[])=>{query.filters.push(args);return q;},is:(...args:any[])=>{query.filters.push(args);return q;},gte:()=>q,order:()=>q,limit:()=>q,range:()=>q,maybeSingle:()=>q,then:(resolve:any)=>{const status=query.filters.find(f=>f[0]==='status')?.[1];const dupFiltered=query.filters.some(f=>f[0]==='duplicate_of_repair_id');const visible=h.receipts.filter((r:any)=>!dupFiltered||!r.duplicate_of_repair_id);const count=status==='verified'?visible.length:status==='queued'?h.queued:0;return Promise.resolve(resolve({data:table==='paris_code_repairs'&&status==='verified'&&!head?(h.truncate?[]:visible):data,count:head?count:null,error:head&&h.countError?{message:'count unavailable'}:null}));}};return q;
}})}));
import {GET} from '@/apps/admin/app/api/paris/supervision/route';
import {evaluateRepairCompletion} from '@/lib/ai/runtime/completion-evidence.mjs';
/** A repair row carrying the complete certification receipt the shared
 * reader now requires (execution-lease contract), with the completion
 * evidence sealed by the real gate evaluator. */
const certifiedRow=(id:string,sha:string)=>{
 const src='b'.repeat(40);
 const verification:any={tests:'passed',deployments:'passed',exactRuntimeSha:true,runtimeVerifiedAt:'2026-12-01T22:00:00Z',acceptedReleaseSha:sha,
  symptom:'Independent regression tests and exact production runtime verified.',
  runtimeOrigins:['admin','app','www'].map(host=>({origin:'https://'+host+'.elevateforhumanity.org',commit:sha,verified:true})),
  pullRequest:{number:3210,headSha:src},
  protectedMergeResult:{merged:true,mergeCommitSha:sha,headSha:src,prNumber:3210},
  ciEvidence:{runId:48061261511,sha,workflow:'ci.yml',conclusion:'success'},
  webDeploymentEvidence:{sha,parentRunId:23,productionJobIds:[1,2,3,4,5],
   components:['admin','lms','marketing'].map((component,index)=>({component,jobIds:[1,2,3,4].map(n=>10*index+n)}))},
  releaseAcceptance:[
   {workflow:'e2e-desktop-chrome.yml',sha,runId:24,attempt:1,jobIds:[1,2,3,4,5,6,7,8,9]},
   {workflow:'accessibility-monitor.yml',sha,runId:25,attempt:1,jobIds:[9]}]};
 const snapshot={id,status:'verified',release_sha:sha,source_job_id:null,candidate:{branch:{sha:src}}};
 const gate=evaluateRepairCompletion(snapshot,verification,sha);
 if(!gate.complete)throw Error('fixture receipt incomplete: '+gate.missing.join(','));
 return {id,status:'verified',release_sha:sha,verification:{...verification,completionEvidence:gate.evidence}};
};
beforeEach(()=>{h.queries=[];h.denied=false;h.receipts=[];h.queued=0;h.countError=false;h.truncate=false;});
it('selected course supervision reads only its worker and correlated repairs',async()=>{
 const id='00000000-0000-4000-8000-000000000001';const response=await GET(new NextRequest('https://admin.example/api/paris/supervision?buildId='+id));
 expect(response.status).toBe(200);
 expect(h.queries.find(q=>q.table==='ultimate_build_jobs').filters).toContainEqual(['build_id',id]);
 expect(h.queries.find(q=>q.table==='paris_code_repairs').filters).toContainEqual(['source_job_id',['selected-job']]);
 expect(response.headers.get('cache-control')).toBe('no-store');
});
it('unauthorized and malformed requests cannot read supervision records',async()=>{
 h.denied=true;expect((await GET(new NextRequest('https://admin.example/api/paris/supervision'))).status).toBe(403);expect(h.queries).toHaveLength(0);
 h.denied=false;expect((await GET(new NextRequest('https://admin.example/api/paris/supervision?buildId=invalid'))).status).toBe(400);expect(h.queries).toHaveLength(0);
});

it('counts only certified repairs and does not hide a stall behind legacy verified labels',async()=>{
 h.queued=1;
 h.receipts=[{id:'legacy',status:'verified',release_sha:null}];
 const response=await GET(new NextRequest('https://admin.example/api/paris/supervision'));
 expect(response.status).toBe(200);
 expect((await response.json()).codeRepair.summary).toMatchObject({verified:0,recordedVerified:1,uncertifiedVerified:1,stalled:true});
 h.receipts.push(certifiedRow('certified','a'.repeat(40)));
 const second=await GET(new NextRequest('https://admin.example/api/paris/supervision'));
 expect((await second.json()).codeRepair.summary).toMatchObject({verified:1,recordedVerified:2,uncertifiedVerified:1});
});
it('fails closed when a count or certification inventory is unavailable',async()=>{
 h.countError=true;
 expect((await GET(new NextRequest('https://admin.example/api/paris/supervision'))).status).toBe(503);
 h.countError=false;h.receipts=[{id:'legacy',status:'verified'}];h.truncate=true;
 expect((await GET(new NextRequest('https://admin.example/api/paris/supervision'))).status).toBe(503);
});

it('scopes counts and certification pages to the same selected job IDs as the visible repairs',async()=>{
  h.receipts=[{id:'legacy',status:'verified',release_sha:null}];
  const response=await GET(new NextRequest('https://admin.example/api/paris/supervision?buildId=00000000-0000-4000-8000-000000000001'));
  expect(response.status).toBe(200);
  const queries=h.queries.filter(q=>q.table==='paris_code_repairs');
  expect(queries.length).toBeGreaterThan(9);
  for(const query of queries)expect(query.filters).toContainEqual(['source_job_id',['selected-job']]);
});

it('a linked duplicate does not count toward verified totals; the survivor counts once',async()=>{
 const survivor=certifiedRow('survivor','a'.repeat(40));
 const duplicate={...certifiedRow('duplicate','a'.repeat(40)),duplicate_of_repair_id:'survivor'};
 const legacy={id:'legacy',status:'verified',release_sha:null};
 h.receipts=[survivor,duplicate,legacy];
 const response=await GET(new NextRequest('https://admin.example/api/paris/supervision'));
 expect(response.status).toBe(200);
 expect((await response.json()).codeRepair.summary).toMatchObject({verified:1,recordedVerified:2,uncertifiedVerified:1});
 const verifiedQueries=h.queries.filter(q=>q.table==='paris_code_repairs'&&q.filters.some((f:any[])=>f[0]==='status'&&f[1]==='verified'));
 expect(verifiedQueries.length).toBeGreaterThan(0);
 for(const query of verifiedQueries)expect(query.filters).toContainEqual(['duplicate_of_repair_id',null]);
});
