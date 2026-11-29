import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {dispatchQueuedCourseJob} from './dispatch-course-job.mjs';
import {projectionBackend} from '../qa/projection-backend.mjs';

// Exercise the dispatcher's actual REST query, but never give this probe a
// Google runner or return jobs to the launch path. Reads only; no claims/writes.
// Public-key QA validates the real filtered projection with limit=0 against
// the existing isolated schema, without exposing rows or changing its RLS.
// Row-level pause/pool behavior is covered by dispatch-course-job.test.mjs;
// only the trusted production probe certifies observed row-level filtering.
export async function probeCourseDispatchQueue({env=process.env,request=fetch,
 wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}) {
 const {qa,base,key,headers}=projectionBackend(env, 'https://cuxzzpsyufcewtmicszk.supabase.co');
 let sampled=0,eligible=0;
 const read=async url=>{
  // The projection is read-only. Retry bounded network timeouts without ever
  // turning a missing/invalid response or HTTP error into a passing CI gate.
  let rows;
  for(let attempt=0;attempt<3;attempt++){
   try{
    const response=await request(url,{headers,
     redirect:'error',signal:AbortSignal.timeout(15000)});
    if(!response.ok)throw Error('COURSE_QUEUE_PROJECTION_HTTP_'+response.status);
    rows=await response.json();
    break;
   }catch(error){
    if(error?.name!=='TimeoutError')throw error;
    if(attempt===2)throw Error('COURSE_QUEUE_PROJECTION_TIMEOUT');
    await wait(500*(attempt+1));
   }
  }
  assert.ok(Array.isArray(rows),'COURSE_QUEUE_PROJECTION_INVALID');
  for(const row of rows)assert.ok(row.build && !Array.isArray(row.build) &&
   Object.hasOwn(row.build,'owner_paused'),'COURSE_QUEUE_PARENT_PROJECTION_INVALID');
  return rows;
 };
 await dispatchQueuedCourseJob({env:{...env,SUPABASE_SERVICE_ROLE_KEY:key},
  queueUrl:new URL('/rest/v1/ultimate_build_jobs',base),run:(_command,args)=>{
  assert.deepEqual(args.slice(0,4),['run','jobs','executions','list'],'PROBE_CANNOT_LAUNCH_WORK');
  return '[]';
 },request:async url=>{
  if(qa){
   const schemaOnly=new URL(url);
   schemaOnly.searchParams.set('limit','0');
   const rows=await read(schemaOnly);
   assert.equal(rows.length,0,'COURSE_QUEUE_SCHEMA_PROBE_MUST_NOT_READ_ROWS');
   return {ok:true,json:async()=>[]};
  }
  // Also inspect existing rows independent of queue state so an empty queue
  // cannot conceal an invalid relationship shape or JSON projection.
  const sample=new URL(url);
  sample.searchParams.delete('or');sample.searchParams.delete('build.or');
  sample.searchParams.delete('build.profile->>ownerPaused');
  sample.searchParams.delete('build.active_pools');
  sample.searchParams.set('limit','1');
  sampled=(await read(sample)).length;
  assert.ok(sampled>0,'COURSE_QUEUE_PROJECTION_NO_SAMPLE');
  const rows=await read(url);
  assert.ok(rows.every(row=>row.build.owner_paused===false || row.build.owner_paused==='false'),
   'COURSE_QUEUE_PAUSED_FILTER_FAILED');
  // build_id is UNIQUE in ultimate_autopilot_pools: PostgREST projects this
  // inverse relationship as an object, or null after the active-pool anti-join.
  assert.ok(rows.every(row=>row.build.active_pools===null),
   'COURSE_QUEUE_ACTIVE_POOL_FILTER_FAILED');
  eligible=rows.length;
  return {ok:true,json:async()=>[]};
 }});
 const result={projectionVerified:true,pausedFilterVerified:!qa,sampledRows:sampled,eligibleRows:eligible,readOnly:true,validationScope:qa?'schema-only':'observed-row-filter'};
 console.info(JSON.stringify(result));return result;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
 await probeCourseDispatchQueue();
