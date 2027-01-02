/** Deterministic contracts shared by PARIS discovery and completion checks. */
export function isRepairableCourseFailure(job) {
  if (job?.status !== 'failed' || !job.monitor?.enabled || /owner|pause/i.test(job.monitor?.reason ?? '')) return false;
  const error = String(job.last_error ?? '');
  // A dependency needs its real evidence, rather than another source patch.
  if (isCourseDependencyFailure(error)) return false;
  // REPAIR_PRODUCER_UNCHANGED means a producer already re-ran and emitted byte-
  // identical output. No repository change can alter a deterministic producer's
  // output for the same input, so a code repair for it is guaranteed to finish
  // "without a verifiable repository change" (the observed 160-blocked stall).
  // These belong to the content/source recovery path, never code repair.
  if (/REPAIR_PRODUCER_UNCHANGED/i.test(error)) return false;
  return /ULTIMATE_INTERNAL_REPAIR_REQUIRED|LEARNER_RUNTHROUGH_CHECK_FAILED|quality|frozen|timeline|replay|PICTURE_CUE_NOT_ALIGNED_TO_SPEECH|PREMIUM_TEACHING_CUE_NOT_ALIGNED|TEACHING_PICTURE_|TEACHING_PHOTO_REPLACEMENT_REQUIRED|INSTRUCTIONAL_VISUAL_REPLACEMENT_REQUIRED|NARRATION_DUPLICATION|MEDIA_SCENE_NARRATION_MISMATCH|CAPTION_SYNC_FAILED|AUDIO_SYNC_FAILED|NARRATION_ANALYSIS_UNTRUSTED_AUDIO_URL/i.test(error);
}

export function isCourseDependencyFailure(error) {
  // ULTIMATE_AUTOPILOT_SUCCESSOR_REQUIRED is the source-revision state
  // one generation on: the source profile was edited after the pool was
  // seeded and the job was superseded. It is the same dependency/state
  // signal as ULTIMATE_AUTOPILOT_SOURCE_REVISION_REQUIRED — its remedy
  // is source reconciliation, never a code repair — and omitting it let
  // the claim gate fall through to 'repair' the moment a source job's
  // mutable last_error was overwritten by supersession (the 32-row
  // no-change loop, Dec 23–29, 2026).
  return /OWNER_PAUSED|AUTHORIZ|LICENSE_APPROVAL_REQUIRED|MEDIA_LICENSE_REQUIRED|MEDIA_SOURCE_APPROVAL_REQUIRED|ULTIMATE_SCENE_LICENSE_RELEVANCE_ASSIGNMENT_REQUIRED|ULTIMATE_AUTOPILOT_SOURCE_REVISION_REQUIRED|ULTIMATE_AUTOPILOT_SUCCESSOR_REQUIRED|ULTIMATE_SOURCE_PUBLICATION_APPROVAL_REQUIRED|HTTP_(?:401|403)|HTTP (?:401|403)/i.test(String(error ?? ''));
}

/** A new worker, successful dispatch, or preview is not production acceptance. */
export function courseRepairOutcome({ repairId, releaseSha, sourceJobId, job, build, lessonAcceptance }) {
  const resumedOriginal = job?.id === sourceJobId &&
    Number.isSafeInteger(job.payload?.codeRepairSourceGeneration) &&
    job.execution_generation > job.payload.codeRepairSourceGeneration;
  if (!job || (job.id === sourceJobId && !resumedOriginal) || job.payload?.codeRepairId !== repairId ||
      job.payload?.codeRepairSha !== releaseSha || job.build_id !== build?.id)
    return { state: 'pending', reason: 'Waiting for the correlated repair execution.' };
  if (job.status === 'failed') return { state: 'failed', reason: 'The repaired course execution failed; saved work is preserved.' };
  // Three-role lesson jobs cannot be certified by a course-level published flag.
  // The exact correlated lesson must have a published canonical video and a
  // learner runthrough receipt. A completed worker is not learner acceptance.
  if (job.status === 'completed' && job.payload?.autopilot) {
    if (lessonAcceptance?.published === true && lessonAcceptance?.learnerPassed === true)
      return {state:'passed',reason:'The original lesson job completed; canonical video publication and learner acceptance passed.'};
    return {state:'pending',reason:'Lesson completed, but canonical publication and learner acceptance remain unverified.'};
  }
  if (job.status === 'completed' && build.status === 'published')
    return { state: 'passed', reason: 'The correlated worker completed and canonical course publication passed.' };
  return { state: 'pending', reason: 'Waiting for course quality checks and canonical publication.' };
}

export async function readCourseOutcome(db, repair, targetSha, resumed, build){
    let lessonAcceptance;
    const competencyId=resumed?.payload?.autopilot?.competencyId;
    const canonicalId=build.profile?.canonicalLessonIds?.[competencyId];
    if(resumed?.status==='completed' && competencyId && canonicalId){
     const lesson=await db.from('course_lessons').select('status,is_published,video_status,video_url')
      .eq('id',canonicalId).eq('course_id',build.course_id).maybeSingle();
     if(lesson.error)throw lesson.error;
     const saved=await db.from('ultimate_lesson_builds').select('id').eq('build_id',build.id).eq('competency_id',competencyId).maybeSingle();
     if(saved.error)throw saved.error;
     const learner=saved.data?await db.from('ultimate_lesson_steps').select('state').eq('lesson_build_id',saved.data.id).eq('step','learner_runthrough').maybeSingle():{data:null,error:null};
     if(learner.error)throw learner.error;
     lessonAcceptance={published:lesson.data?.status==='published'&&lesson.data.is_published===true&&lesson.data.video_status==='complete'&&Boolean(lesson.data.video_url),learnerPassed:learner.data?.state==='passed'};
    }
    return courseRepairOutcome({repairId:repair.id,releaseSha:targetSha,sourceJobId:repair.source_job_id,job:resumed,build,lessonAcceptance});
}
