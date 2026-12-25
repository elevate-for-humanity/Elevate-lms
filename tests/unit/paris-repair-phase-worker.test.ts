import {expect,it} from 'vitest';
import {runParisRepairPhaseJob} from '@/lib/ai/runtime/repair-phase-worker';

// A minimal PostgREST-shaped fake: rpc() never claims, and the phase-job
// read applies the recorded eq() filters to the canned rows.
function fakeDb(jobs:any[]){
 return {
  rpc:async()=>({data:null,error:null}),
  from:(table:string)=>{
   if(table!=='paris_repair_phase_jobs')throw Error('unexpected table '+table);
   const filters:Record<string,unknown>={};
   const chain:any={
    select:()=>chain,
    eq:(column:string,value:unknown)=>{filters[column]=value;return chain;},
    order:()=>chain,
    limit:()=>chain,
    maybeSingle:async()=>{
     const row=jobs
      .filter(job=>Object.entries(filters).every(([column,value])=>job[column]===value))
      .sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)))[0];
     return {data:row??null,error:null};
    },
   };
   return chain;
  },
 };
}

const staleFailedJob={
 id:'job-run-1',repair_id:'repair-1',phase:'prepare',run_id:111,
 status:'failed',error_code:'REPAIR_WORKFLOW_AUTHORITY_REQUIRED',
 created_at:'2026-12-24T21:40:00.000Z',
};

it('a run-scoped work call is never answered by a previous runs terminal job',async()=>{
 const outcome=await runParisRepairPhaseJob({
  workerId:'workflow:222:1',repairId:'repair-1',runId:222,db:fakeDb([staleFailedJob]),
 });
 // The fresh run must see "nothing claimed yet" so its loop proceeds to
 // enqueue its own phase job; the stale failure is not its outcome.
 expect(outcome).toEqual({claimed:false});
});

it('the owning run still hears its own terminal phase outcome',async()=>{
 const outcome=await runParisRepairPhaseJob({
  workerId:'workflow:111:1',repairId:'repair-1',runId:111,db:fakeDb([staleFailedJob]),
 });
 expect(outcome).toMatchObject({claimed:false,status:'failed',jobId:'job-run-1',errorCode:'REPAIR_WORKFLOW_AUTHORITY_REQUIRED'});
});

it('an unscoped caller keeps the repair-wide terminal read',async()=>{
 const outcome=await runParisRepairPhaseJob({
  workerId:'tick:1',repairId:'repair-1',db:fakeDb([staleFailedJob]),
 });
 expect(outcome).toMatchObject({claimed:false,status:'failed',jobId:'job-run-1',errorCode:'REPAIR_WORKFLOW_AUTHORITY_REQUIRED'});
});

it('a run-scoped caller with no job of its own and no history claims nothing',async()=>{
 const outcome=await runParisRepairPhaseJob({
  workerId:'workflow:222:1',repairId:'repair-1',runId:222,db:fakeDb([]),
 });
 expect(outcome).toEqual({claimed:false});
});
