/** Read-only investigation of one failed independent-practice scene. Run only in
 * the existing CPU worker image, with preinstalled local Whisper weights. This
 * command cannot generate, attach or publish media or admit a queue attempt. */
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {pathToFileURL} from 'node:url';
import {promisify} from 'node:util';
import {narrationCoverage} from '../../lib/video/narration-coverage.mjs';
import {narrationTokens} from '../../lib/ultimate-course-builder/instructional/narration-numbers.mjs';
import {narrationCoverageSeverity} from '../../lib/ultimate-course-builder/instructional/approved-delivery.mjs';
import {independentSpeechWindows} from '../../lib/video/independent-speech-windows.mjs';
import {decodeFloatPcm,LOCAL_TRANSCRIPTION_MODEL} from '../../lib/video/local-transcription.mjs';
import {transcribeDecodedAudio} from '../../lib/video/local-transcription-worker.mjs';

const checkpoint = Object.freeze({
  course:'5a72b6d1-6a05-4294-832b-0a836ac4a74d', build:'88b2275e-ab36-4aad-b696-c5ebe491fd4e',
  lesson:'66ef0de2-64b3-4f1d-8784-0956b7ef521b', saved:'67c569e2-8018-476f-9799-449149d17e78',
  competency:'icbp-3-4', scene:'scene:seg-09-independent-practice',
});
const seals = Object.freeze({
  instructor_script:'f88222cbf10fa559b164396bd8e4fba8c4f3fe3b893ea785346ec923b0d73f35',
  natural_narration:'90a10eef9a1cc5c3c485a06eeda4838a852ebceac61104ba1772652db4a8c86f',
  synchronization:'6ee305e637de81b13ce5dddc0f077ee27addd2a6009fa2b19849eb9abd25160d',
  lesson_film_render:'70d3157d0f23a005860691bba4689cf277b5ce689f7c2f79621103ca1a97a1f6',
});
const project = 'https://cuxzzpsyufcewtmicszk.supabase.co';
const expectedAmounts = ['900','500','300','680','80','1000','200'];
const maxBytes = 512 * 1024 * 1024;
const execute = promisify(execFile);
const requireProof = (condition,reason) => { if(!condition) throw Error('ICBP_INSPECTION_'+reason); };
const numeric = text=>narrationTokens(text).filter(word=>/^\d/.test(word));
const sameNumbers = text=>JSON.stringify(numeric(text))===JSON.stringify(expectedAmounts);

// Do not disclose private media locations or decoded text in the caller's log.
export function assessDecodedScene(script,transcript) {
  requireProof(typeof script==='string' && sameNumbers(script),'SCRIPT_CHANGED');
  requireProof(typeof transcript==='string' && transcript.trim(),'EMPTY_TRANSCRIPT');
  const coverage=narrationCoverage(script,transcript);
  const severity=narrationCoverageSeverity(coverage,true);
  const amountsMatch=sameNumbers(transcript) && !narrationTokens(transcript).includes('minus');
  return {coverage, severity, amountsMatch, sceneMatched:amountsMatch && severity!=='error',
    mediaAcceptanceVerified:false, publicationAuthorized:false};
}

export async function readScene(db,validate) {
  const [canonical,build,lesson]=await Promise.all([
    db.from('course_lessons').select('id,slug,order_index,status,is_published,video_url,media_quality_status')
      .eq('id',checkpoint.lesson).eq('course_id',checkpoint.course).single(),
    db.from('ultimate_course_builds').select('profile').eq('id',checkpoint.build).eq('course_id',checkpoint.course).single(),
    db.from('ultimate_lesson_builds').select('artifacts,findings,status').eq('id',checkpoint.saved)
      .eq('build_id',checkpoint.build).eq('competency_id',checkpoint.competency).single(),
  ]);
  const c=canonical.data,p=build.data?.profile,l=lesson.data;
  requireProof(!canonical.error&&!build.error&&!lesson.error && c?.id===checkpoint.lesson &&
    c.slug===checkpoint.competency && c.order_index===13 && c.status==='published' && c.is_published===true &&
    c.video_url===null && c.media_quality_status==='unverified' && p?.canonicalLessonIds?.[checkpoint.competency]===checkpoint.lesson &&
    p.lessonPresentation==='approved-premium-v1' && l?.status==='built_with_findings','SCOPE_CHANGED');
  const errors=l.findings?.filter(f=>f.severity==='error');
  requireProof(errors?.length===1 && errors[0].step==='finished_media_qa' &&
    errors[0].code==='MEDIA_SCENE_NARRATION_MISMATCH' &&
    errors[0].message==='MEDIA_SCENE_NARRATION_MISMATCH:'+checkpoint.scene+':0.741','FINDING_CHANGED');
  const a=l.artifacts;
  for (const [step,expected] of Object.entries(seals)) {
    requireProof(a?.[step]?.contractEvidence?.outputHash===expected && validate(a[step]),'EVIDENCE_CHANGED');
  }
  const render=a.lesson_film_render.render;
  const segment=a.synchronization.timeline?.segments?.[8];
  const scene=render?.sceneData?.scenes?.[8];
  const script=a.instructor_script.script?.segments?.[8]?.text;
  const spoken=a.natural_narration.narration?.segments?.[8]?.text;
  const start=render.sceneData.scenes.slice(0,8).reduce((sum,s)=>sum+s.durationSeconds,0);
  requireProof(scene?.id===checkpoint.scene && sameNumbers(script) && scene.dialogue===script && spoken===script &&
    segment?.text===script && Math.abs(segment.startSeconds-start)<.001 && start>0 &&
    Math.abs(segment.endSeconds-start-scene.durationSeconds)<.001 && scene.durationSeconds>0 &&
    scene.durationSeconds<60 && segment.endSeconds<=render.duration,'TIMELINE_CHANGED');
  const url=new URL(render.videoUrl);
  requireProof(url.origin==='https://elevate-course-media.s3.us-east-005.backblazeb2.com'&&
    url.pathname.startsWith('/course-videos/generated-lessons/lesson-'+checkpoint.lesson+'-') &&
    url.pathname.endsWith('.mp4')&&!url.username&&!url.password&&!url.hash,'MEDIA_ORIGIN');
  return {script,start,duration:scene.durationSeconds,url};
}

async function inspect() {
  requireProof(process.env.NEXT_PUBLIC_SUPABASE_URL===project && process.env.SUPABASE_SERVICE_ROLE_KEY,'DATABASE');
  const [{createClient},{currentEvidence},{resolveStoredNarrationUrl},transformers]=await Promise.all([
    import('@supabase/supabase-js'),import('../../lib/ultimate-course-builder/core/lesson-contract.ts'),
    import('../../lib/ultimate-course-builder/quality/narration-audio-analysis.ts'),import('@huggingface/transformers'),
  ]);
  const db=createClient(project,process.env.SUPABASE_SERVICE_ROLE_KEY,{
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
    global:{fetch:(url,options)=>{
      requireProof(new URL(url).origin===project && (options.method??'GET')==='GET','READ_ONLY');
      return fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(30000)});
    }},
  });
  const scene=await readScene(db,currentEvidence);
  // Fail closed if local model files are unavailable. No model downloads,
  // provider fallback, script prompts, synthetic narration or retries of a job.
  transformers.env.allowRemoteModels=false;
  const asr=await transformers.pipeline('automatic-speech-recognition',LOCAL_TRANSCRIPTION_MODEL,
    {device:'cpu',dtype:'q8',local_files_only:true});
  const work=await mkdtemp(join(tmpdir(),'icbp-scene-'));
  try {
    const url=await resolveStoredNarrationUrl(scene.url.toString());
    requireProof(url.origin===scene.url.origin && url.pathname===scene.url.pathname,'MEDIA_SOURCE_CHANGED');
    const response=await fetch(url,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(120000)});
    const size=Number(response.headers.get('content-length'));
    requireProof(response.status===200 && response.body && Number.isSafeInteger(size) && size>0 && size<=maxBytes,'FILM_READ');
    const digest=createHash('sha256');
    let bytes=0;
    const file=join(work,'lesson.mp4');
    await pipeline(response.body,async function* (source) {
      for await(const chunk of source){
        bytes+=chunk.byteLength;
        requireProof(bytes<=size,'FILM_SIZE');
        digest.update(chunk);yield chunk;
      }
    },createWriteStream(file,{flags:'wx',mode:0o600}));
    requireProof(bytes===size,'TRUNCATED_FILE');
    const {stdout}=await execute('ffmpeg',['-hide_banner','-loglevel','error','-protocol_whitelist','file,pipe',
      '-ss',String(scene.start),'-i',file,'-t',String(scene.duration),'-vn','-ac','1','-ar','16000','-f','f32le','pipe:1'],
      {encoding:'buffer',timeout:60000,maxBuffer:8*1024*1024,env:{PATH:process.env.PATH}});
    const pcm=decodeFloatPcm(stdout);
    requireProof(Math.abs(pcm.length/16000-scene.duration)<.1,'DECODE_LENGTH');
    const result=await independentSpeechWindows({
      read:async textProfile=>(await transcribeDecodedAudio(pcm,asr,{wordTimings:false,textProfile})).text,
      minimumCoverage:.75,coverage:transcript=>narrationCoverage(scene.script,transcript),
    });
    return {...assessDecodedScene(scene.script,result.transcript),scene:checkpoint.scene,mediaSha256:digest.digest('hex'),
      model:LOCAL_TRANSCRIPTION_MODEL,profile:result.profile,seconds:pcm.length/16000};
  }finally{
    await rm(work,{recursive:true,force:true});
    await asr.dispose?.();
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const result=await inspect();
    process.stdout.write(JSON.stringify(result)+'\n');
    if(!result.sceneMatched)process.exitCode=1;
  } catch(error) {
    const reason=/^ICBP_INSPECTION_[A-Z_]+$/.test(error?.message)?error.message:'ICBP_INSPECTION_UNAVAILABLE';
    process.stderr.write(reason+'\n');process.exitCode=1;
  }
}
