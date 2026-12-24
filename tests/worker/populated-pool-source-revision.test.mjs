import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {planPopulatedPoolSourceRevision,sourceCompetencyId} from '../../scripts/gcp/reconcile-draft-source-pool.mjs';
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'
 ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const hash=v=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
const COMP_A='aaaaaaaa-1111-4222-8333-444444444444';
const COMP_B='f3f6d492-dead-4222-bf50-4e56ebe3d18d';
function fixture(){
 const lessonA={id:'course-lesson:'+COMP_A,text:'Teach week one orientation.'};
 const lessonB={id:'course-lesson:'+COMP_B,text:'Teach IRS Link & Learn account setup.'};
 const inclusion={id:'course:'+COMP_B,text:"Required inclusion for this lesson (owner directive, Dec 23, 2026): This lesson must teach students how to apply for their IRS Preparer Tax Identification Number (PTIN) — the number on a preparer's own filing."};
 const shared={ownerPaused:false,publishCompletedLessons:true,competencies:[{id:COMP_A},{id:COMP_B}]};
 const poolProfile={...shared,instructionalSources:[lessonA,lessonB]};
 const buildProfile={...shared,instructionalSources:[lessonA,lessonB,inclusion]};
 const job=(id,competencyId)=>({id,build_id:'build',status:'failed',attempts:1,execution_generation:1,
  last_error:'ULTIMATE_AUTOPILOT_SOURCE_REVISION_REQUIRED',lease_expires_at:null,
  payload:{autopilot:{role:'instruction',competencyId,poolId:'pool',version:'three-role-v1'}}});
 return {build:{id:'build',status:'running',course_id:'course',profile:buildProfile},
  pool:{id:'pool',build_id:'build',state:'active',coordinator_job_id:'coordinator',profile:poolProfile,profile_hash:hash(poolProfile)},
  jobs:[job('job-a',COMP_A),job('job-b',COMP_B),
   {id:'coordinator',build_id:'build',status:'queued',attempts:0,execution_generation:1,last_error:null,lease_expires_at:null,payload:{}}],
  inclusion};
}
test('source ids map to competencies through their scope prefix',()=>{
 assert.equal(sourceCompetencyId('course-lesson:'+COMP_A),COMP_A);
 assert.equal(sourceCompetencyId('course:'+COMP_B),COMP_B);
 assert.equal(sourceCompetencyId('unscoped'),null);
 assert.equal(sourceCompetencyId(undefined),null);
});
test('plans the live shape: populated pool, one provenance-marked addition, lesson-scoped ids',()=>{
 const f=fixture();const plan=planPopulatedPoolSourceRevision(f);
 assert.equal(plan.revisionKind,'populated-pool-additive-revision-v1');
 assert.deepEqual(plan.addedSourceIds,['course:'+COMP_B]);
 assert.deepEqual(plan.addedMappings,[{sourceId:'course:'+COMP_B,competencyId:COMP_B}]);
 assert.equal(plan.sourceCount,3);
 assert.deepEqual([...plan.jobIds].sort(),['job-a','job-b']);
 assert.equal(plan.previousPoolHash,f.pool.profile_hash);
 assert.equal(plan.newPoolHash,hash(f.build.profile));
 assert.equal(plan.publicationPostureChanged,false);
 assert.match(plan.sql,/'source_pool_revision_archived'/);
 assert.match(plan.sql,/'source_revision_reconciled'/);
 assert.match(plan.sql,/source_pool_revision_archived/);
 assert.match(plan.sql,/preparer''s own filing/,'added entry text is embedded with quotes escaped');
 assert.match(plan.sql,/UPDATE public\.ultimate_autopilot_pools/);
 assert.doesNotMatch(plan.sql,/UPDATE public\.ultimate_course_builds SET profile/,'the build profile is the current source and is never rewritten');
});
test('refuses a mutation of a pooled source',()=>{
 const f=fixture();
 f.build.profile.instructionalSources[0]={...f.build.profile.instructionalSources[0],text:'Edited after seeding.'};
 assert.throws(()=>planPopulatedPoolSourceRevision(f),/may not mutate/);
});
test('refuses a removal of a pooled source',()=>{
 const f=fixture();
 f.build.profile.instructionalSources=f.build.profile.instructionalSources.filter(s=>s.id!=='course-lesson:'+COMP_A);
 assert.throws(()=>planPopulatedPoolSourceRevision(f),/may not remove/);
});
test('refuses an addition without a recorded provenance directive',()=>{
 const f=fixture();
 f.build.profile.instructionalSources[2]={...f.inclusion,text:'Required inclusion for this lesson: teach PTIN signup.'};
 assert.throws(()=>planPopulatedPoolSourceRevision(f),/no recorded provenance directive/);
});
test('refuses an addition that maps to no competency of the build',()=>{
 const f=fixture();
 f.build.profile.instructionalSources[2]={...f.inclusion,id:'course:99999999-8888-4777-8666-555555555555'};
 assert.throws(()=>planPopulatedPoolSourceRevision(f),/does not map to a build competency/);
});
test('refuses an unrelated profile change riding along with the revision',()=>{
 const f=fixture();f.build.profile.other='unrelated';
 assert.throws(()=>planPopulatedPoolSourceRevision(f),/only the source set may differ/);
});
test('refuses the empty pool: that shape stays with draft-source recovery',()=>{
 const f=fixture();f.pool.profile={...f.pool.profile,instructionalSources:[]};
 f.pool.profile_hash=hash(f.pool.profile);
 assert.throws(()=>planPopulatedPoolSourceRevision(f),/empty pool belongs to draft-source recovery/);
});
test('refuses when no addition exists, when a job carries another error, and when the pool hash lies',()=>{
 const noAdd=fixture();
 noAdd.build.profile.instructionalSources=noAdd.build.profile.instructionalSources.slice(0,2);
 assert.throws(()=>planPopulatedPoolSourceRevision(noAdd),/no additive source revision/);
 const wrongError=fixture();wrongError.jobs[0].last_error='OTHER_FAILURE';
 assert.throws(()=>planPopulatedPoolSourceRevision(wrongError));
 const badHash=fixture();badHash.pool.profile_hash='0'.repeat(64);
 assert.throws(()=>planPopulatedPoolSourceRevision(badHash),/pool snapshot hash mismatch/);
 const running=fixture();running.jobs[1].status='running';
 assert.throws(()=>planPopulatedPoolSourceRevision(running),/active work must not be replaced/);
});
