import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {assessDecodedScene,readScene} from './inspect-icbp-equation-scene.mjs';
import {classifyCourseSourcePaths} from '../gcp/course-release-scope.mjs';

const script='Now solve these multi-part transactions independently without netting unrelated accounts together. '+
 'A client pays nine hundred dollars in advance, and the firm subsequently earns five hundred dollars of that total. '+
 'Next, remit three hundred dollars against an existing vendor bill, process a six-hundred-eighty-dollar loan payment '+
 'with eighty dollars interest, and record one thousand dollars in gross wages with two hundred dollars withheld. '+
 'Independently log customer advances, supplier payments, wage deductions, and split loan installments without netting accounts.';
// Reconstructed numeric spelling. The original failed inspector retained a score only.
const numericSpelling='now solve these multi part transactions independently without netting unrelated accounts together '+
 'a client pays $900 in advance and the firm subsequently earns $500 of that total '+
 'next remit $300 against an existing vendor bill process a $680 loan payment with $80 interest '+
 'and record $1,000 in gross wages with $200 withheld '+
 'independently log customer advances supplier payments wage deductions and split loan installments without netting accounts';

test('independent-practice instruction and all seven amounts survive ASR digit spellings',()=>{
 const result=assessDecodedScene(script,numericSpelling);
 assert.ok(result.coverage>.98);
 assert.equal(result.amountsMatch,true);
 assert.equal(result.sceneMatched,true);
 assert.equal(result.mediaAcceptanceVerified,false);
 assert.equal(result.publicationAuthorized,false);
 assert.equal(assessDecodedScene(script,script).coverage,1);
});
test('a good aggregate score cannot hide a wrong, missing, negative or reordered amount',()=>{
 for(const altered of [numericSpelling.replace('$680','$68'),numericSpelling.replace('$200',''),
   numericSpelling.replace('$500','-$500'), numericSpelling.replace('$900','$500').replace('earns $500','earns $900'),
   numericSpelling.replace('$80','$80.12')]){
    const result=assessDecodedScene(script,altered);
    assert.ok(result.coverage>.9);
    assert.equal(result.amountsMatch,false);
    assert.equal(result.sceneMatched,false);
 }
 assert.throws(()=>assessDecodedScene(script,''),/EMPTY_TRANSCRIPT/);
 assert.throws(()=>assessDecodedScene(script.replace('nine hundred','three hundred'),numericSpelling),/SCRIPT_CHANGED/);
 assert.equal(assessDecodedScene(script,'$900 $500 $300 $680 $80 $1,000 $200').sceneMatched,false);
});
function fixture(){
 const lesson='66ef0de2-64b3-4f1d-8784-0956b7ef521b';
 const scene='scene:seg-09-independent-practice';
 const seq=value=>[...Array.from({length:8},()=>({durationSeconds:30})),value];
 const artifact=(outputHash,values)=>({contractEvidence:{outputHash},...values});
 const artifacts={
   instructor_script:artifact('f88222cbf10fa559b164396bd8e4fba8c4f3fe3b893ea785346ec923b0d73f35',
     {script:{segments:seq({text:script})}}),
   natural_narration:artifact('90a10eef9a1cc5c3c485a06eeda4838a852ebceac61104ba1772652db4a8c86f',
     {narration:{segments:seq({text:script})}}),
   synchronization:artifact('6ee305e637de81b13ce5dddc0f077ee27addd2a6009fa2b19849eb9abd25160d',
     {timeline:{segments:seq({startSeconds:240,endSeconds:276,text:script})}}),
   lesson_film_render:artifact('70d3157d0f23a005860691bba4689cf277b5ce689f7c2f79621103ca1a97a1f6',
     {render:{sceneData:{scenes:seq({dialogue:script,durationSeconds:36,id:scene})},duration:422,
      videoUrl:'https://elevate-course-media.s3.us-east-005.backblazeb2.com/course-videos/generated-lessons/lesson-'+lesson+'-fixture.mp4'}}),
 };
 const rows={course_lessons:{id:lesson,slug:'icbp-3-4',order_index:13,status:'published',is_published:true,video_url:null,media_quality_status:'unverified'},
  ultimate_course_builds:{profile:{canonicalLessonIds:{'icbp-3-4':lesson},lessonPresentation:'approved-premium-v1'}},
  ultimate_lesson_builds:{status:'built_with_findings',artifacts,findings:[{step:'finished_media_qa',severity:'error',code:'MEDIA_SCENE_NARRATION_MISMATCH',message:'MEDIA_SCENE_NARRATION_MISMATCH:'+scene+':0.741'}]}};
 const calls=[];
 const db={from(table){ const args={};calls.push([table,args]);return {select(){return this;},eq(k,v){args[k]=v;return this;},single:async()=>({data:rows[table]})};}};
 return {db,rows,artifacts,calls};
}
test('the read is scoped to the canonical lesson, its existing build and its failed checkpoint',async()=>{
 const f=fixture();const result=await readScene(f.db,()=>true);
 assert.equal(result.start,240);assert.equal(result.duration,36);
 assert.deepEqual(f.calls,[
  ['course_lessons',{id:'66ef0de2-64b3-4f1d-8784-0956b7ef521b',course_id:'5a72b6d1-6a05-4294-832b-0a836ac4a74d'}],
  ['ultimate_course_builds',{id:'88b2275e-ab36-4aad-b696-c5ebe491fd4e',course_id:'5a72b6d1-6a05-4294-832b-0a836ac4a74d'}],
  ['ultimate_lesson_builds',{id:'67c569e2-8018-476f-9799-449149d17e78',build_id:'88b2275e-ab36-4aad-b696-c5ebe491fd4e',competency_id:'icbp-3-4'}],
 ]);
 await assert.rejects(readScene(f.db,()=>false),/EVIDENCE_CHANGED/);
});
test('changed enrollment-independent scope, publication, source, timeline and film location fail before private reads',async()=>{
 for(const mutate of [
  f=>{f.rows.course_lessons.video_url='already-published';},
  f=>{f.rows.ultimate_course_builds.profile.canonicalLessonIds['icbp-3-4']='another';},
  f=>{f.rows.ultimate_lesson_builds.findings[0].code='OTHER';},
  f=>{f.artifacts.lesson_film_render.contractEvidence.outputHash='changed';},
  f=>{f.artifacts.natural_narration.narration.segments[8].text='other';},
  f=>{f.artifacts.synchronization.timeline.segments[8].endSeconds=277;},
  f=>{f.artifacts.lesson_film_render.render.videoUrl='https://untrusted.invalid/file.mp4';},
 ]){
  const f=fixture(); mutate(f);
  await assert.rejects(readScene(f.db,()=>true),/ICBP_INSPECTION_/);
 }
});
test('a missing protected environment fails before reads and never falls back to paid transcription',()=>{
 const file=fileURLToPath(new URL('./inspect-icbp-equation-scene.mjs',import.meta.url));
 const run=spawnSync(process.execPath,[file],{encoding:'utf8',env:{PATH:process.env.PATH,AI_TRANSCRIPTION_PROVIDER:'cloudflare'}});
 assert.equal(run.status,1);assert.equal(run.stdout,'');assert.equal(run.stderr.trim(),'ICBP_INSPECTION_DATABASE');
 assert.equal(classifyCourseSourcePaths(['scripts/courses/inspect-icbp-equation-scene.mjs','scripts/courses/inspect-icbp-equation-scene.test.mjs']).required,false);
});
