import { logger } from '@/lib/logger';
import { checkEligibilityAndAuthorize } from '@/lib/services/exam-eligibility';
import { after, NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getCurrentUser } from '@/lib/auth';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import {
  recordStepCompletion,
  recordStepUncompletion,
  enforceCheckpointGate,
} from '@/lib/lms/engine';
import type { CheckpointGateError } from '@/lib/lms/engine';
import { assertLessonAccess, accessErrorResponse } from '@/lib/lms/access-control';
import { checkCompetencyGate } from '@/lib/lms/competency-gate';
import { resolveCourseEnrollment } from '@/lib/enrollment/resolve-course-enrollment';
import { enrollmentAllowsProgress } from '@/lib/enrollment/enrollment-flow';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { hasRequiredLessonWorkbook } from '@/lib/lms/lesson-workbook';
import { hasRequiredManufacturingSimulation } from '@/lib/lms/manufacturing-simulation-progress';
import { checkRequiredLessonWork, reportCourseBlockToParis } from '@/lib/lms/lesson-requirements';
import { decideSeatTimeGate } from '@/lib/lms/seat-time-policy';
import { checkBookkeepingFinalPrerequisites } from '@/lib/lms/bookkeeping-final-prerequisites';
import {
  effectiveRequiredWatchPercent,
  isSecondsEvidenceEffectivelyComplete,
  isVideoEffectivelyComplete,
  lessonDurationSeconds,
} from '@/lib/lms/video-completion';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

const MINIMUM_SEAT_TIME: Record<string, number> = {
  lesson: 90,
  reading: 90,
  video: 120,
  quiz: 30,
  checkpoint: 30,
  exam: 30,
  lab: 60,
  assignment: 60,
};

async function _POST(request: NextRequest, { params }: { params: Promise<{ lessonId: string }> }) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
    if (rateLimited) return rateLimited;

    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { lessonId } = await params;
    try {
      await assertLessonAccess(user.id, lessonId);
    } catch (error) {
      const { status, body } = accessErrorResponse(error);
      return NextResponse.json(body, { status });
    }

    const requestBody = await request.json().catch(() => ({}));
    const timeSpentSeconds = Math.min(
      Math.max(1, Number(requestBody.timeSpentSeconds) || 1),
      4 * 60 * 60,
    );

    const db = await requireAdminClient();
    const { data: lesson, error: lessonError } = await db
      .from('course_lessons')
      .select('id,course_id,module_id,title,slug,lesson_type,duration_minutes,video_url,content_json')
      .eq('id', lessonId)
      .maybeSingle();
    if (lessonError || !lesson) {
      return NextResponse.json({ error: 'Lesson not found' }, { status: 404 });
    }

    const enrollment = await resolveCourseEnrollment(user.id, lesson.course_id);
    if (!enrollment) {
      return NextResponse.json({ error: 'Not enrolled in this course' }, { status: 403 });
    }

    const enrollmentStatus = String(enrollment.status || '').toLowerCase();
    if (enrollmentStatus === 'pending_approval') {
      return NextResponse.json({ error: 'Enrollment pending approval' }, { status: 403 });
    }
    // Funding verification is a staff/agency back-office process (owner
    // directive, Dec 14, 2026): it never gates a student's progress. An
    // enrollment awaiting funding verification counts as active here —
    // enrollmentAllowsProgress carries that rule; funding flags
    // (funding_confirmed / funding_verified / funding source) are never
    // consulted for student access.
    if (!enrollmentAllowsProgress(enrollment)) {
      return NextResponse.json({ error: 'Enrollment is not active' }, { status: 403 });
    }

    const prerequisites = await checkBookkeepingFinalPrerequisites(db, user.id, lesson);
    if (prerequisites.allowed === false) {
      return NextResponse.json({ error: prerequisites.error, code: prerequisites.code }, { status: 403 });
    }

    if (!(await hasRequiredLessonWorkbook(db, lesson.course_id, lessonId, user.id))) {
      return NextResponse.json(
        {
          error:
            'Complete and save the matching workbook activities and chapter review beneath this lesson, then try again.',
          code: 'LESSON_WORKBOOK_REQUIRED',
        },
        { status: 403 },
      );
    }
    if (!(await hasRequiredManufacturingSimulation(db, lesson.course_id, lessonId, user.id))) {
      return NextResponse.json(
        {
          error:
            'Complete and save the virtual workplace practice beneath this lesson, including every critical decision, then try again.',
          code: 'LESSON_SIMULATION_REQUIRED',
        },
        { status: 403 },
      );
    }

    // No-skip: required assignments authored in the Course Builder (rows in
    // the assignments table for this lesson) must be submitted first. The
    // check fails OPEN on any data problem — the learner is never blocked
    // by unreadable required-work data; the block is routed to PARIS
    // instead (see lib/lms/lesson-requirements.ts).
    const requiredWork = await checkRequiredLessonWork(db, {
      userId: user.id,
      lessonId,
      courseId: lesson.course_id,
    });
    if (!requiredWork.allowed) {
      return NextResponse.json(
        {
          error: `Complete the required assignment(s) for this lesson before marking it complete: ${requiredWork.missing.map((assignment) => assignment.title).join(', ')}`,
          code: 'REQUIRED_WORK_INCOMPLETE',
          missingAssignments: requiredWork.missing,
        },
        { status: 403 },
      );
    }

    try {
      await enforceCheckpointGate(user.id, lessonId, lesson.course_id);
    } catch (gateError) {
      const gate = gateError as CheckpointGateError;
      if (gate.code === 'CHECKPOINT_NOT_PASSED') {
        return NextResponse.json(
          {
            error: gate.message,
            code: gate.code,
            checkpointLessonId: gate.checkpointLessonId,
            requiredScore: gate.requiredScore,
          },
          { status: 403 },
        );
      }
      throw gateError;
    }

    const { canCompleteLesson } = await import('@/lib/ojt/canCompleteLesson');
    if (!(await canCompleteLesson(user.id, lessonId))) {
      return NextResponse.json(
        {
          error: 'Complete required shop work before finishing this lesson',
          code: 'OJT_INCOMPLETE',
        },
        { status: 403 },
      );
    }

    const competencyGate = await checkCompetencyGate(db, { userId: user.id, lessonId, deferObservation: after });
    if (!competencyGate.allowed) {
      return NextResponse.json(
        {
          error: 'Instructor sign-off required before this lesson can be marked complete.',
          code: 'COMPETENCY_SIGNOFF_REQUIRED',
          pendingChecks: competencyGate.missingKeys,
        },
        { status: 403 },
      );
    }

    const contentType = lesson.lesson_type || 'lesson';
    if (['quiz', 'checkpoint', 'exam'].includes(contentType)) {
      const { data: passingScore, error: scoreError } = await db
        .from('checkpoint_scores')
        .select('id')
        .eq('user_id', user.id)
        .eq('course_id', lesson.course_id)
        .eq('lesson_id', lessonId)
        .eq('passed', true)
        .limit(1)
        .maybeSingle();
      if (scoreError) throw scoreError;
      if (!passingScore) {
        return NextResponse.json(
          { error: 'Required assessment must be passed before marking this lesson complete' },
          { status: 403 },
        );
      }
    }

    const contentJson =
      lesson.content_json && typeof lesson.content_json === 'object'
        ? (lesson.content_json as Record<string, any>)
        : {};
    const experience =
      contentJson.experience && typeof contentJson.experience === 'object'
        ? (contentJson.experience as Record<string, any>)
        : null;
    const timeline = experience?.instructionalTimeline;
    const interactiveVideo = experience?.interactiveVideo;
    const requiredWatchPercent = Number(
      timeline?.requiredWatchPercent ?? interactiveVideo?.requiredWatchPercent ?? 95,
    );
    const hasRequiredVideo = Boolean(lesson.video_url && (timeline || interactiveVideo));
    if (hasRequiredVideo) {
      const [{ data: videoProgress, error: videoProgressError }, { data: lessonProgress }] =
        await Promise.all([
          db
            .from('learner_video_progress')
            .select('progress_percent,completed,last_position_seconds')
            .eq('user_id', user.id)
            .eq('course_id', lesson.course_id)
            .eq('lesson_id', lessonId)
            .maybeSingle(),
          db
            .from('lesson_progress')
            .select('progress_percent,progress_seconds')
            .eq('user_id', user.id)
            .eq('lesson_id', lessonId)
            .maybeSingle(),
        ]);
      if (videoProgressError) throw videoProgressError;
      // Owner ruling (Dec 24, 2026): a lesson watched effectively in full
      // counts COMPLETE. Two evidence sources exist and can disagree (the
      // exhibit: lesson_progress at 99% / 340.9 of 342.4 seconds while
      // learner_video_progress read 0%), so the gate accepts either —
      // percent evidence against the ruling threshold, or watched seconds
      // reaching 98% of the real duration (lib/lms/video-completion.ts).
      // The player's own `completed` flag, which only flips when every
      // in-video check question is attempted, is sufficient but no longer
      // necessary. Standalone quiz/checkpoint/exam lessons still require
      // a passing score (gate above), and the workbook/simulation/
      // required-work/OJT/competency gates are unchanged.
      const durationSeconds = lessonDurationSeconds(contentJson);
      const percentEvidence = isVideoEffectivelyComplete(
        videoProgress?.progress_percent,
        requiredWatchPercent,
      );
      const secondsEvidence = isSecondsEvidenceEffectivelyComplete(
        lessonProgress?.progress_seconds,
        durationSeconds,
      );
      if (videoProgress?.completed !== true && !percentEvidence && !secondsEvidence) {
        return NextResponse.json(
          {
            error: `Watch the lesson video through to the end before finishing this lesson.`,
            code: 'INTERACTIVE_VIDEO_INCOMPLETE',
            requiredWatchPercent: effectiveRequiredWatchPercent(requiredWatchPercent),
            actualWatchPercent: Math.max(
              Number(videoProgress?.progress_percent ?? 0),
              Number(lessonProgress?.progress_percent ?? 0),
            ),
          },
          { status: 403 },
        );
      }
      if (videoProgress?.completed !== true) {
        // The system recomputes the record itself: the watch evidence met
        // the threshold, so the stored row is brought into agreement with
        // it (same rule as public.recompute_lesson_effective_completions()).
        const repairedPercent = Math.max(
          Number(videoProgress?.progress_percent ?? 0),
          Number(lessonProgress?.progress_percent ?? 0),
        );
        const repairedPosition = Math.max(
          Number(videoProgress?.last_position_seconds ?? 0),
          Number(lessonProgress?.progress_seconds ?? 0),
        );
        await db.from('learner_video_progress').upsert(
          {
            user_id: user.id,
            course_id: lesson.course_id,
            lesson_id: lessonId,
            progress_percent: repairedPercent,
            last_position_seconds: repairedPosition,
            completed: true,
            completed_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,lesson_id' },
        );
      }
    }

    const configuredSeatTime = Number(
      timeline?.minimumSeatTimeSeconds ?? interactiveVideo?.minimumSeatTimeSeconds ?? 0,
    );
    const minimumSeconds = Math.max(MINIMUM_SEAT_TIME[contentType] ?? 30, configuredSeatTime);
    const { data: apprentice } = await db
      .from('apprentices')
      .select('id')
      .eq('user_id', user.id)
      .eq('status', 'active')
      .maybeSingle();
    let effectiveTimeSpentSeconds = timeSpentSeconds;
    if (apprentice) {
      const { data: theorySessions, error: theorySessionError } = await db
        .from('theory_activity_sessions')
        .select('active_seconds')
        .eq('user_id', user.id)
        .eq('lesson_id', lessonId);
      if (theorySessionError) throw theorySessionError;
      effectiveTimeSpentSeconds = (theorySessions || []).reduce(
        (sum: number, session: any) => sum + Number(session.active_seconds || 0),
        0,
      );
    }
    // Seat-time policy (Elizabeth, approved Dec 18, 2026): the floor stays a
    // gate only for apprentice/RTI-scoped lessons. For non-apprentice
    // self-paced lessons a shortfall never dead-ends in a 403 — the
    // completion is recorded and the shortfall is routed to PARIS as an
    // audited exception with the required vs actual seconds.
    const seatTimeDecision = decideSeatTimeGate({
      apprenticeScoped: Boolean(apprentice),
      effectiveSeconds: effectiveTimeSpentSeconds,
      minimumSeconds,
    });
    let seatTimeException: { required: number; actual: number } | null = null;
    if (seatTimeDecision.outcome === 'blocked') {
      return NextResponse.json(
        {
          error: 'Minimum time requirement not met',
          required: seatTimeDecision.required,
          actual: seatTimeDecision.actual,
        },
        { status: 403 },
      );
    }
    if (seatTimeDecision.outcome === 'exception') {
      seatTimeException = {
        required: seatTimeDecision.required,
        actual: seatTimeDecision.actual,
      };
      void reportCourseBlockToParis({
        db,
        fingerprint: `lesson-block:${lessonId}:seat-time-shortfall`,
        goal:
          `Seat-time exception recorded for a self-paced learner: user ${user.id} completed ` +
          `lesson ${lessonId} ("${lesson.title}", course ${lesson.course_id}) below the ` +
          `seat-time floor — required ${seatTimeDecision.required}s, actual ` +
          `${seatTimeDecision.actual}s. Per the approved policy (Dec 18, 2026) the completion ` +
          `stands and this exception is the audit note. Review whether the floor or this ` +
          `lesson's configured seat time is correct; do not un-complete the learner.`,
        candidate: {
          kind: 'seat_time_exception',
          lessonId,
          courseId: lesson.course_id,
          userId: user.id,
          lessonType: contentType,
          requiredSeconds: seatTimeDecision.required,
          actualSeconds: seatTimeDecision.actual,
        },
      });
    }

    logger.info('Lesson completing', {
      userId: user.id,
      lessonId,
      courseId: lesson.course_id,
      lessonTitle: lesson.title,
    });

    const completionResult = await recordStepCompletion(
      user.id,
      lessonId,
      lesson.course_id,
      enrollment.id,
      effectiveTimeSpentSeconds,
    );
    const completedAt = new Date().toISOString();
    if (apprentice) {
      await db
        .from('theory_activity_sessions')
        .update({ status: 'completed', ended_at: completedAt, updated_at: completedAt })
        .eq('user_id', user.id)
        .eq('lesson_id', lessonId)
        .in('status', ['active', 'paused']);
    }

    try {
      const { data: linkedCompetencies } = await db
        .from('lesson_competencies')
        .select('competency_id')
        .eq('lesson_id', lessonId);
      for (const { competency_id } of linkedCompetencies ?? []) {
        const [{ data: competency }, { data: existing }] = await Promise.all([
          db
            .from('competencies')
            .select('minimum_touchpoints')
            .eq('id', competency_id)
            .maybeSingle(),
          db
            .from('student_competency_progress')
            .select('id,touchpoints,is_mastered')
            .eq('user_id', user.id)
            .eq('competency_id', competency_id)
            .maybeSingle(),
        ]);
        const newTouchpoints = (existing?.touchpoints ?? 0) + 1;
        const isMastered = newTouchpoints >= (competency?.minimum_touchpoints ?? 1);
        await db.from('student_competency_progress').upsert(
          {
            user_id: user.id,
            competency_id,
            program_id: enrollment.program_id,
            touchpoints: newTouchpoints,
            is_mastered: isMastered,
            mastered_at: isMastered && !existing?.is_mastered ? completedAt : undefined,
            updated_at: completedAt,
          },
          { onConflict: 'user_id,competency_id' },
        );
      }
    } catch (competencyError) {
      logger.warn('Competency progress update failed (non-fatal):', competencyError);
    }

    const { progressPercent, courseCompleted, certificateNumber } = completionResult;
    if (courseCompleted) {
      try {
        const { checkProgramCompletion, completeProgramEnrollment } =
          await import('@/lib/lms/completion-evaluator');
        const completedPrograms = await checkProgramCompletion(user.id, lesson.course_id);
        for (const program of completedPrograms) {
          await completeProgramEnrollment(
            program.program_enrollment_id,
            program.user_id,
            program.program_id,
          );
        }
      } catch (programError) {
        logger.error(
          '[program-completion] Check failed (non-fatal):',
          programError instanceof Error ? programError : new Error(String(programError)),
        );
      }
    }

    let eligibilityResult: Awaited<ReturnType<typeof checkEligibilityAndAuthorize>> | null = null;
    if (enrollment.program_id) {
      try {
        const { data: primaryCredential } = await db
          .from('program_credentials')
          .select('credential_id')
          .eq('program_id', enrollment.program_id)
          .eq('is_primary', true)
          .maybeSingle();
        if (primaryCredential?.credential_id) {
          eligibilityResult = await checkEligibilityAndAuthorize(
            user.id,
            primaryCredential.credential_id,
            enrollment.program_id,
          );
          // Course finished + eligible: open the credential attempt so the
          // exam lifecycle (funding, scheduling, issuance) can engage.
          // Idempotent — repeat completions never duplicate an open attempt.
          if (courseCompleted && eligibilityResult.isEligible) {
            try {
              const { ensureCredentialAttemptOnCourseCompletion } =
                await import('@/lib/services/credential-pipeline');
              await ensureCredentialAttemptOnCourseCompletion(
                user.id,
                primaryCredential.credential_id,
                enrollment.program_id,
              );
            } catch (attemptError) {
              logger.error(
                '[credential-pipeline] Attempt creation failed (non-fatal):',
                attemptError instanceof Error
                  ? attemptError
                  : new Error(String(attemptError)),
              );
            }
          }
        }
      } catch (eligibilityError) {
        logger.error(
          '[credential-pipeline] Eligibility check failed (non-fatal):',
          eligibilityError instanceof Error
            ? eligibilityError
            : new Error(String(eligibilityError)),
        );
      }
    }

    try {
      const xapiEndpoint = process.env.XAPI_LRS_ENDPOINT;
      if (xapiEndpoint) {
        const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || PLATFORM_DEFAULTS.siteUrl;
        void fetch(`${siteUrl}/api/xapi/statement`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            actor: { objectType: 'Agent', account: { homePage: siteUrl, name: user.id } },
            verb: {
              id: 'http://adlnet.gov/expapi/verbs/completed',
              display: { 'en-US': 'completed' },
            },
            object: {
              objectType: 'Activity',
              id: `${siteUrl}/lms/courses/${lesson.course_id}/lessons/${lessonId}`,
              definition: {
                name: { 'en-US': lesson.title },
                type: 'http://adlnet.gov/expapi/activities/lesson',
              },
            },
            result: { completion: true, success: true },
            timestamp: completedAt,
          }),
        }).catch(() => undefined);
      }
    } catch {
      // xAPI remains optional.
    }

    return NextResponse.json({
      success: true,
      lessonId,
      lessonTitle: lesson.title,
      completed: true,
      completedAt,
      ...(seatTimeException ? { seatTimeException } : {}),
      courseProgress: {
        progressPercent,
        courseCompleted,
        certificateNumber: certificateNumber ?? null,
      },
      credentialEligibility: eligibilityResult
        ? {
            isEligible: eligibilityResult.isEligible,
            blockingReason: eligibilityResult.blockingReason,
            authorizationCreated: eligibilityResult.authorizationCreated,
          }
        : null,
    });
  } catch (error) {
    logger.error(
      'Lesson complete API error:',
      error instanceof Error ? error : new Error(String(error)),
    );
    return NextResponse.json({ error: 'Failed to complete lesson' }, { status: 500 });
  }
}

async function _DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ lessonId: string }> },
) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
    if (rateLimited) return rateLimited;
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { lessonId } = await params;
    const db = await requireAdminClient();
    const { data: lesson } = await db
      .from('course_lessons')
      .select('course_id')
      .eq('id', lessonId)
      .maybeSingle();
    if (!lesson?.course_id)
      return NextResponse.json({ error: 'Lesson not found' }, { status: 404 });

    try {
      await assertLessonAccess(user.id, lessonId);
      const enrollment = await resolveCourseEnrollment(user.id, lesson.course_id);
      if (!enrollment) {
        return NextResponse.json({ error: 'Not enrolled in this course' }, { status: 403 });
      }
      await recordStepUncompletion(user.id, lessonId, lesson.course_id);
    } catch (error) {
      logger.error(
        'recordStepUncompletion failed:',
        error instanceof Error ? error : new Error(String(error)),
      );
      return NextResponse.json({ error: 'Failed to mark lesson incomplete' }, { status: 500 });
    }

    return NextResponse.json({ success: true, lessonId, completed: false });
  } catch (error) {
    logger.error(
      'Lesson uncomplete API error:',
      error instanceof Error ? error : new Error(String(error)),
    );
    return NextResponse.json({ error: 'Failed to uncomplete lesson' }, { status: 500 });
  }
}

export const POST = withApiAudit(
  '/api/lessons/[lessonId]/complete',
  _POST as unknown as (req: Request, ...args: any[]) => Promise<Response>,
);
export const DELETE = withApiAudit(
  '/api/lessons/[lessonId]/complete',
  _DELETE as unknown as (req: Request, ...args: any[]) => Promise<Response>,
);
