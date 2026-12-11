import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {google,PROJECT} from './runtime-config.mjs';
import {inspectRegionalCapacity,isTerminalExecution} from './regional-capacity.mjs';
const region='us-east1',name='elevate-course-builder-parallel';
const read=(args,r=region)=>JSON.parse(google([...args,'--project='+PROJECT,'--region='+r,'--format=json']));
const queueUrl='https://cuxzzpsyufcewtmicszk.supabase.co/rest/v1/ultimate_build_jobs';

export function standardWorkerQueueFilter(now=new Date()) {
 return {
  select:'id,attempts,max_attempts,ultimate_course_builds!inner(courses!inner(status),active_pool:ultimate_autopilot_pools())',
  status:'eq.queued',available_at:`lte.${now.toISOString()}`,
  'payload->autopilot':'is.null','ultimate_course_builds.profile->>ownerPaused':'eq.false',
  'ultimate_course_builds.courses.status':'neq.archived',
  'ultimate_course_builds.status':'not.in.(archived,published,cancelled,canceled)',
  external_execution_id:'is.null',
  'ultimate_course_builds.active_pool.state':'eq.active','ultimate_course_builds.active_pool':'is.null',
  order:'priority.asc,available_at.asc,created_at.asc,id.asc',limit:'20',
 };
}

export function selectParallelClaims(rows, prefix, startedAt, now=Date.now()) {
 const claims=new Map();
 const jobs=new Set();
 for (const row of rows) {
  if (row.status!=='running' || !row.id || !row.lease_owner?.startsWith(`${prefix}-`) ||
      !(Date.parse(row.heartbeat_at)>=startedAt) || !(Date.parse(row.lease_expires_at)>now) ||
      claims.has(row.lease_owner) || jobs.has(row.id)) continue;
  jobs.add(row.id);
  claims.set(row.lease_owner,row.id);
 }
 return [...claims.values()];
}

async function queueRows(query) {
 const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 if (!key) throw Error('Course queue credential unavailable');
 const response=await fetch(`${queueUrl}?${new URLSearchParams(query)}`,{
  headers:{apikey:key,Authorization:`Bearer ${key}`},signal:AbortSignal.timeout(30000),
 });
 if (!response.ok) throw Error('Course queue verification read failed');
 return response.json();
}
async function main() {
 const source=read(['run','jobs','describe','elevate-course-builder'],'us-central1');
 const task=source.spec.template.spec.template.spec;
 if(task.containers.length!==1||!/@sha256:[a-f0-9]{64}$/.test(task.containers[0].image))throw Error('Verified immutable worker image required');
 const pending=await queueRows(standardWorkerQueueFilter());
 const candidates=pending.filter(j=>j.attempts<j.max_attempts);
 if(candidates.length<2)throw Error('Two runnable courses required; no duplicate execution launched');
 const capacity=await inspectRegionalCapacity({region,task:{...task,containers:[...task.containers,...task.containers]}});
 console.log(JSON.stringify({kind:'regionalCapacity',...capacity}));
 if(!capacity.fits)throw Error('Second region does not have approved capacity for two tasks');
 const jobs=read(['run','jobs','list']);
 if(jobs.some(j=>j.metadata.name===name)) {
  const running=read(['run','jobs','executions','list','--job='+name]).filter(e=>!isTerminalExecution(e));
  if(running.length)throw Error('Parallel worker already active; no duplicate launched');
 }
 const directory=mkdtempSync(join(tmpdir(),'course-regional-'));
 try {
  const job={apiVersion:'run.googleapis.com/v1',kind:'Job',metadata:{name,namespace:PROJECT},spec:structuredClone(source.spec)};
  job.spec.template.spec.taskCount=2;job.spec.template.spec.parallelism=2;
  const file=join(directory,'job.json');writeFileSync(file,JSON.stringify(job),{mode:0o600});
  google(['run','jobs','replace',file,'--project='+PROJECT,'--region='+region,'--quiet']);
  const verified=read(['run','jobs','describe',name]);
  if(verified.spec.template.spec.template.spec.containers[0].image!==task.containers[0].image||Number(verified.spec.template.spec.taskCount)!==2)throw Error('Regional clone readback mismatch');
  const executionPrefix=`regional-${randomUUID()}`;
  const startedAt=Date.now();
  google(['run','jobs','execute',name,'--project='+PROJECT,'--region='+region,'--tasks=2',
   `--update-env-vars=ULTIMATE_WORKER_ID=${executionPrefix}`,'--async','--quiet']);
  console.log(JSON.stringify({kind:'regionalLaunch',region,job:name,tasks:2,imagePreserved:true}));
  for(let i=0;i<60;i++) {
   const rows=await queueRows({select:'id,status,heartbeat_at,lease_owner,lease_expires_at',
    status:'eq.running',lease_owner:`like.${executionPrefix}-*`});
   const ids=selectParallelClaims(rows,executionPrefix,startedAt);
   if(ids.length===2){console.log(JSON.stringify({kind:'parallelClaims',jobIds:ids,allRunning:true}));return;}
   await new Promise(r=>setTimeout(r,5000));
  }
  throw Error('Parallel workers launched but fresh claims were not verified');
 } finally {rmSync(directory,{recursive:true,force:true});}
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
 main().catch(e=>{console.error(JSON.stringify({parallelStarted:false,reason:e.code||'parallel_start_failed',detail:e.message}));process.exitCode=1;});
