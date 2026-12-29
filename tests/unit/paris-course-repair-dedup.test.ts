import {beforeEach,expect,it,vi} from 'vitest';
const h=vi.hoisted(()=>({original:'original-repair' as string|null,upsert:vi.fn(),lookupError:null as Error|null,upsertConflict:false}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:async()=>({from:()=>{
 const q:any={select:()=>q,eq:()=>q,neq:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>({data:h.original?{id:h.original}:null,error:h.lookupError}),then:(resolve:any)=>Promise.resolve(resolve({data:h.original?[{id:h.original,status:'queued'}]:[],error:h.lookupError})),upsert:(row:any)=>{h.upsert(row);return {select:()=>({maybeSingle:async()=>({data:h.upsertConflict?null:{id:'new-repair'},error:null})})};}};return q;
}})}));
vi.mock('@/lib/devstudio/github-token',()=>({getGitHubHeaders:async()=>({})}));
import {enqueueParisRepair} from '@/lib/ai/runtime/code-repair';
beforeEach(()=>{h.original='original-repair';h.lookupError=null;h.upsertConflict=false;h.upsert.mockReset();});
it('reuses the original source-job receipt across unrelated main SHAs',async()=>{
 for(const fingerprint of ['course:source:quality:sha-a','course:source:quality:sha-b'])expect(await enqueueParisRepair({actorId:'owner',goal:'inspect',sourceJobId:'source',fingerprint})).toEqual({id:'original-repair'});
 expect(h.upsert).not.toHaveBeenCalled();
});
it('new source repairs use one durable key without a source-release suffix',async()=>{
 h.original=null;
 expect(await enqueueParisRepair({actorId:'owner',goal:'inspect',sourceJobId:'source',fingerprint:'legacy-sha-key'})).toEqual({id:'new-repair'});
 expect(h.upsert).toHaveBeenCalledWith(expect.objectContaining({fingerprint:'course:source:quality',source_job_id:'source'}));
});
it('does not create a duplicate if the existing-source lookup fails',async()=>{
 h.lookupError=Error('lookup failed');
 await expect(enqueueParisRepair({actorId:'owner',goal:'inspect',sourceJobId:'source'})).rejects.toThrow('lookup failed');
 expect(h.upsert).not.toHaveBeenCalled();
});

it('an explicit-fingerprint resubmission returns the ORIGINAL repair id and never upserts',async()=>{
 expect(await enqueueParisRepair({actorId:'owner',goal:'inspect',fingerprint:'deployment:.github/workflows/ci.yml:abc'})).toEqual({id:'original-repair'});
 expect(h.upsert).not.toHaveBeenCalled();
});
it('a goal-fingerprint upsert conflict returns the ORIGINAL repair id, not a null receipt',async()=>{
 h.original='original-repair';h.upsertConflict=true;
 expect(await enqueueParisRepair({actorId:'owner',goal:'inspect the same defect twice'})).toEqual({id:'original-repair'});
 expect(h.upsert).toHaveBeenCalledTimes(1);
});
