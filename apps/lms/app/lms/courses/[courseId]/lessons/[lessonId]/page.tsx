import HvacChapterEquipmentScenes from '@/components/lms/HvacChapterEquipmentScenes';
import { throwIfAuthVerificationUnavailable } from '@/lib/supabase/auth-errors';
import { getHvacAccessMode } from '@/lib/lms/hvac-access-mode';
import { stripStoredOptionPrefix } from '@/lib/lms/quiz-option-text';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ArrowLeft, BookOpen, CheckCircle2, Clock3, Video } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import InteractiveLessonExperience from '@/components/lms/InteractiveLessonExperience';
import LessonSceneReview from '@/components/lms/LessonSceneReview';
import LessonResources from '@/components/lms/LessonResources';
import { sanitizeLessonHtml } from '@/lib/security/sanitize-html';
import { lessonActivityView, requestedLessonActivity } from '@/lib/lms/lesson-activity-view';
import HvacCourseSimulation from '@/components/lms/HvacCourseSimulation';
import Hvac3dLab from '@/components/lms/Hvac3dLab';
import { getHvacSimulationDefinition } from '@/lib/lms/hvac-course-simulations';
import { getHvac3dLabDefinition } from '@/lib/lms/hvac-3d-lab';
import Hvac3dGuidedExercise from '@/components/lms/Hvac3dGuidedExercise';
import { resolveHvac3dLessonMount } from '@/lib/lms/hvac-3d-lesson-dispatch';
import { HVAC_COURSE_ID } from '@/lib/lms/hvac-workbook-contract';
import AITeachingPlayer, { type TeachingSlide } from '@/components/lms/AITeachingPlayer';
import { getInstructorForCourse } from '@/lib/ai-instructors';
import LessonProgressClient from './LessonProgressClient';
import LessonFocusShell from '@/components/lms/LessonFocusShell';
import LearningWorkspace from '@/components/lms/LearningWorkspace';
import LessonPicker from '@/components/lms/LessonPicker';
import type { Checkpoint } from '@/components/lms/InteractiveVideoPlayer';
import {
  clampCheckpointsToDuration,
  lessonDurationSeconds,
} from '@/lib/lms/video-completion';
import LessonVideoCompletion from '@/components/lms/LessonVideoCompletion';
import { resolveCoursePreview } from '@/lib/admin/course-preview';
import { courseResolvesFor, userHasCourseAccess } from '@/lib/lms/course-access';
import { getLessonNavigation } from '@/lib/lms/lesson-navigation';
import { assertLessonAccess } from '@/lib/lms/access-control';
import { requireAdminClient } from '@/lib/supabase/admin';
import { resolveTheoryClockApplies } from '@/lib/lms/theory-clock-scope';
import {
  canonicalBeautyApprenticeshipSlug,
  loadBeautyPaymentGate,
} from '@/lib/apprenticeship/beauty-payment-gate.mjs';
import { managedLessonPlaybackUrl } from '@/lib/storage/lesson-playback';
import { measuredLessonCues } from '@/lib/video/measured-lesson-assets';
import { TheoryWindowNotice } from '@/components/apprenticeship/TheoryWindowNotice';
import { TheoryWindowBoundary } from '@/components/apprenticeship/TheoryWindowBoundary';
import { BARBER_WORKBOOK_SLUG, workbookInstructionAnchor } from '@/lib/lms/workbook-lesson-links';
import WorkbookLessonInstruction from '@/components/lms/WorkbookLessonInstruction';
import { lessonKeyTerms } from '@/lib/lms/lesson-key-terms';
import LessonWorkbook from '@/components/lms/LessonWorkbook';
import { loadLessonWorkbook } from '@/lib/lms/lesson-workbook';
import { loadCourseReplacement } from '@/lib/lms/course-replacement';
import ReplacedCourseBanner from '@/components/lms/ReplacedCourseBanner';
import { completeTeachingSlides } from '@/lib/lms/complete-teaching-slides';
import { teachingDeckOrFallback } from '@/lib/lms/teaching-deck';
import { BOOKKEEPING_COURSE_ID } from '@/lib/lms/bookkeeping-workbook-contract';
import ManufacturingSimulation from '@/components/lms/ManufacturingSimulation';
import {
  publicManufacturingSimulation,
} from '@/lib/lms/manufacturing-simulation';
import { loadManufacturingSimulationSpec } from '@/lib/lms/manufacturing-simulation-store';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { loadBarberTheoryGateForCourse } from '@/lib/apprenticeship/barber-theory-gate';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Lesson | Elevate LMS',
  robots: { index: false, follow: false },
};

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function htmlFromContent(content: unknown, renderedHtml?: string | null) {
  if (renderedHtml?.trim()) return renderedHtml;
  if (typeof content === 'string') return content;
  if (content && typeof content === 'object') {
    const record = content as Record<string, unknown>;
    for (const key of ['html', 'content', 'body', 'text']) {
      if (typeof record[key] === 'string') return record[key] as string;
    }
  }
  return '';
}

function plainText(value: string) {
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function teachingSlides(title: string, html: string): TeachingSlide[] {
  const parts = html.split(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi);
  const slides: TeachingSlide[] = [];
  const introduction = plainText(parts[0] ?? '');
  if (introduction) slides.push({ title, narration: introduction.slice(0, 900) });
  for (let index = 1; index < parts.length; index += 2) {
    const heading = plainText(parts[index] ?? '') || title;
    const narration = plainText(parts[index + 1] ?? '');
    if (narration) slides.push({ title: heading, narration: narration.slice(0, 1100) });
  }
  if (!slides.length) slides.push({ title, narration: plainText(html).slice(0, 1100) || title });
  return slides.slice(0, 12);
}

function lessonExperience(contentJson: unknown, content: unknown) {
  const candidates = [contentJson, content];
  for (const candidate of candidates) {
    let record: Record<string, any> | null = null;
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
      record = candidate as Record<string, any>;
    } else if (typeof candidate === 'string') {
      try {
        const parsed = JSON.parse(candidate);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) record = parsed;
      } catch {
        record = null;
      }
    }
    const experience = record?.experience;
    if (experience && typeof experience === 'object' && !Array.isArray(experience)) {
      return experience as Record<string, any>;
    }
  }
  return null;
}

function teachingSlidesFromExperience(
  title: string,
  html: string,
  experience: Record<string, any> | null,
): TeachingSlide[] {
  const readingGuide = experience?.readingGuide;
  const sections = Array.isArray(readingGuide?.sections) ? readingGuide.sections : [];
  const authored = sections
    .map((section: any) => ({
      title: plainText(String(section?.heading ?? '')),
      narration: plainText(String(section?.body ?? '')),
    }))
    .filter((slide: TeachingSlide) => slide.title && slide.narration);
  const summary = plainText(String(readingGuide?.summary ?? ''));
  if (summary) authored.unshift({ title, narration: summary });
  return authored.length ? authored.slice(0, 12) : teachingSlides(title, html);
}

function checkpointsFromTimeline(
  timeline: Record<string, any> | undefined,
  experience: Record<string, any> | null,
): Checkpoint[] {
  const events = Array.isArray(timeline?.events) ? timeline.events : [];
  const questions = Array.isArray(experience?.knowledgeChecks) ? experience.knowledgeChecks : [];
  let questionIndex = 0;
  return events.flatMap((event: any): Checkpoint[] => {
    const timestamp = Number(event?.at);
    if (!Number.isFinite(timestamp) || event?.required === false) return [];
    if (event.type === 'question') {
      const question = questions[questionIndex++];
      if (!question || !Array.isArray(question.options)) return [];
      return [
        {
          type: 'quiz',
          timestamp,
          question: String(question.question),
          options: question.options.map(String),
          answer: Number(question.correct ?? question.correctAnswer),
          explanation: question.explanation ? String(question.explanation) : undefined,
        },
      ];
    }
    if (event.type === 'remediation')
      return [
        { type: 'key-concept', timestamp, concept: `Required review: ${String(event.objective)}` },
      ];
    if (event.type === 'diagram')
      return [
        {
          type: 'key-concept',
          timestamp,
          concept: 'Review the required technical diagram before continuing.',
        },
      ];
    if (event.type === 'pause')
      return [
        {
          type: 'key-concept',
          timestamp,
          concept: 'Pause and confirm the demonstrated step before continuing.',
        },
      ];
    return [];
  });
}

export default async function LessonPage({
  params,
  searchParams,
}: {
  params: Promise<{ courseId: string; lessonId: string }>;
  searchParams?: Promise<{ section?: string | string[]; activity?: string | string[] }>;
}) {
  const { courseId, lessonId } = await params;
  const requested = await searchParams;
  const sectionParam = requested?.section;
  const requestedActivity = requestedLessonActivity(requested?.activity);
  const requestedSection = typeof sectionParam === 'string' && /^[a-z0-9_-]{1,128}$/i.test(sectionParam)
    ? sectionParam : undefined;
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  const authError = verifiedSession.error;

  // Resolve a signed administrator preview before enforcing learner login. Deployment checkpoint: preview handoff fix.
  // Course Builder preview handoffs are read-only and already validate the
  // issuing admin/staff actor, so forcing them through learner authentication
  // defeats the preview flow and causes the redirect loop.
  const preview = await resolveCoursePreview(courseId);
  if (!preview.active) throwIfAuthVerificationUnavailable(authError);
  if (!user && !preview.active) {
    const path = `/lms/courses/${encodeURIComponent(courseId)}/lessons/${encodeURIComponent(lessonId)}`;
    const query = new URLSearchParams();
    if (requestedSection) query.set('section', requestedSection);
    if (requestedActivity) query.set('activity', requestedActivity);
    const destination = query.size ? `${path}?${query}` : path;
    redirect(`/login?redirect=${encodeURIComponent(destination)}`);
  }
  const db = preview.active ? preview.db : supabase;

  // Dec 7, 2026 (X1): same direct-URL resolution rule as the course
  // landing page — no is_active requirement on the course lookup;
  // published courses resolve, unpublished ones resolve for enrolled
  // users only (see lib/lms/course-access.ts).
  const courseQuery = db
    .from('courses')
    .select('id,title,slug,is_active,program_id,status')
    .eq(isUuid(courseId) ? 'id' : 'slug', courseId);
  const { data: course } = await courseQuery.maybeSingle();
  if (!course) notFound();
  if (!preview.active && !courseResolvesFor(course, false)) {
    const adminDb = await requireAdminClient();
    const hasAccess = user ? await userHasCourseAccess(adminDb, user.id, course) : false;
    if (!courseResolvesFor(course, hasAccess)) notFound();
  }
  // A direct lesson URL must not bypass the unpaid beauty-apprenticeship gate.
  // This precedes all lesson content and media reads.
  const beautySlug = canonicalBeautyApprenticeshipSlug(course.slug);
  if (!preview.active && beautySlug && user) {
    const adminDb = await requireAdminClient();
    const paymentGate = await loadBeautyPaymentGate(adminDb, user.id, user.email, beautySlug);
    if (paymentGate?.locked) redirect('/lms/enrollment-pending');
    if (beautySlug === 'barber-apprenticeship') {
      const theoryGate = await loadBarberTheoryGateForCourse(adminDb, {
        userId: user.id,
        courseSlug: course.slug,
      });
      if (theoryGate?.locked) redirect('/apprentice/theory');
    }
  }
  const { data: program } = course.program_id
    ? await db.from('programs').select('slug').eq('id', course.program_id).maybeSingle()
    : { data: null };
  const handsOnClockOnly =
    program?.slug === 'hvac-technician' ||
    /^(hvac(?:-|$)|epa-?608(?:-|$))/i.test(course.slug || '');
  const lessonWidth = handsOnClockOnly ? 'w-full min-w-0' : 'mx-auto max-w-[1600px]';

  // Theory Timeclock scope (dashboard scoping fix, 2026-12-02): the clock
  // belongs only to learners the theory session route would actually
  // track (see resolveTheoryClockApplies). Previously every non-HVAC
  // lesson enabled it, which ordered non-apprentice learners (e.g. a
  // bookkeeping student) to clock in.
  let theoryClockApplies = false;
  if (user && !preview.active && !handsOnClockOnly) {
    const adminDb = await requireAdminClient();
    theoryClockApplies = await resolveTheoryClockApplies(adminDb, user.id, [course.id]);
  }

  // Instructor demonstration (HVAC only): a licensed instructor assigned to
  // teach this course may view the lesson to demonstrate it, without a
  // learner enrollment. Learner pacing and lesson gating do not apply to the
  // demonstration view; unauthorized instructors fall through to the normal
  // learner flow below and are denied exactly as before.
  let instructorDemoRef: string | null = null;
  if (!preview.active && user && course.id === HVAC_COURSE_ID) {
    const adminDb = await requireAdminClient();
    const capacity = await getHvacAccessMode(adminDb, user.id, course.id);
    if (capacity.mode === 'denied') notFound();
    if (capacity.mode === 'instructor') instructorDemoRef = capacity.licenseReference;
  }

  if (!preview.active && user && !instructorDemoRef) {
    const { data: pacing, error: pacingError } = await supabase.rpc('get_my_course_pacing', {
      p_course_id: course.id,
    });
    if (pacingError) throw new Error('Unable to verify lesson release');
    if ((pacing as any)?.theoryWindow?.allowed === false)
      return (
        <main className="mx-auto max-w-4xl p-6">
          <Link href="/apprentice" className="font-bold underline">
            Back to dashboard
          </Link>
          <TheoryWindowNotice access={(pacing as any).theoryWindow} />
        </main>
      );
    const scheduled = (pacing as any)?.lessons?.find((item: any) => item.id === lessonId);
    if (scheduled && !scheduled.available)
      return (
        <main className="mx-auto max-w-3xl space-y-5 p-8">
          <a href={`/lms/courses/${course.id}`} className="font-bold text-cyan-800">
            Back to course schedule
          </a>
          <h1 className="text-3xl font-extrabold">{scheduled.title}</h1>
          <p className="rounded-xl border border-amber-300 bg-amber-50 p-5 font-semibold">
            {scheduled.published
              ? `This lesson opens in training week ${scheduled.releaseWeek}. Complete earlier required lessons before continuing.`
              : 'This lesson is still being produced and verified.'}
          </p>
          <p>
            Follow your {pacing.totalWeeks}-week plan. Assessment and supervised practical
            requirements still apply.
          </p>
        </main>
      );
    await assertLessonAccess(user.id, lessonId);
  }

  let lessonQuery = db
    .from('course_lessons')
    .select(
      'id,module_id,title,slug,content,content_json,rendered_html,video_url,video_config,duration_minutes,lesson_type,learning_objectives,quiz_questions,key_terms,passing_score,is_published,order_index,resources',
    )
    .eq('id', lessonId)
    .eq('course_id', course.id);
  if (!preview.active) lessonQuery = lessonQuery.eq('is_published', true);
  const { data: lesson } = await lessonQuery.maybeSingle();
  if (!lesson) notFound();
  const hvacSimulation = course.id === HVAC_COURSE_ID
    ? getHvacSimulationDefinition(lesson.id)
    : undefined;
  const hasHvacSimulation = Boolean(hvacSimulation);
  const hasHvac3dLab = course.id === HVAC_COURSE_ID && !!getHvac3dLabDefinition(lesson.id);
  // Tier-2 interactive 3D task exercise (null for lessons without a task
  // definition — nothing extra renders for those chapters).
  const hvac3dMount = resolveHvac3dLessonMount(course.id, lesson.id);

  const [{ data: orderedLessons }, { data: moduleRow }, { data: lessonVisual }] = await Promise.all(
    [
      db
        .from('course_lessons')
        .select('id,title,order_index,course_id,is_published')
        .eq('course_id', course.id)
        .match(preview.active ? {} : { is_published: true })
        .order('order_index'),
      lesson.module_id
        ? db
            .from('course_modules')
            .select('order_index')
            .eq('id', lesson.module_id)
            .eq('course_id', course.id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      db
        .from('course_visual_assets')
        .select('asset_url,poster_url,alt_text,caption,media_type,metadata')
        .eq('course_id', course.id)
        .eq('placement', 'lesson')
        .eq('is_active', true)
        .contains('metadata', { lesson_slug: lesson.slug })
        .order('sort_order')
        .limit(1)
        .maybeSingle(),
    ],
  );

  const lessonList = orderedLessons ?? [];
  // Sequential navigation comes from the shared utility so the player,
  // the dashboard and Resume Learning can never disagree about order.
  // Preview mode may include unpublished lessons, which the utility
  // excludes by design; in that case fall back to the fetched order.
  let previous: (typeof lessonList)[number] | null = null;
  let next: (typeof lessonList)[number] | null = null;
  try {
    const navigation = getLessonNavigation(lessonList, course.id, lesson.id);
    previous = navigation.previous;
    next = navigation.next;
  } catch {
    const currentIndex = lessonList.findIndex((item) => item.id === lesson.id);
    previous = currentIndex > 0 ? lessonList[currentIndex - 1] : null;
    next =
      currentIndex >= 0 && currentIndex < lessonList.length - 1
        ? lessonList[currentIndex + 1]
        : null;
  }
  const objectives = Array.isArray(lesson.learning_objectives) ? lesson.learning_objectives : [];
  const questions = Array.isArray(lesson.quiz_questions) ? lesson.quiz_questions : [];
  const keyTerms = lessonKeyTerms(lesson.key_terms);
  const lessonHtml = htmlFromContent(lesson.content, lesson.rendered_html);
  const experience = lessonExperience(lesson.content_json, lesson.content);
  const previewManufacturingSimulation = preview.active && experience?.manufacturingSimulation
    ? await loadManufacturingSimulationSpec(preview.db, course.id, lesson.id, experience.manufacturingSimulation)
    : null;
  const interactiveVideo = experience?.interactiveVideo as Record<string, any> | undefined;
  const instructionalTimeline = experience?.instructionalTimeline as
    | Record<string, any>
    | undefined;
  const authoredVideoCheckpoints = Array.isArray(interactiveVideo?.checkpoints)
    ? (interactiveVideo.checkpoints as Checkpoint[])
    : [];
  // Authored timelines can place a checkpoint past the end of the rendered
  // film, where the player can never present it; clamp every checkpoint
  // into the film's real duration so the set stays completable.
  const videoCheckpoints = clampCheckpointsToDuration(
    authoredVideoCheckpoints.length
      ? authoredVideoCheckpoints
      : checkpointsFromTimeline(instructionalTimeline, experience),
    lessonDurationSeconds(lesson.content_json),
  );
  const videoTranscript =
    Array.isArray(interactiveVideo?.transcript) && interactiveVideo.transcript.length
      ? interactiveVideo.transcript
      : Array.isArray(instructionalTimeline?.captions) && instructionalTimeline.captions.length
        ? instructionalTimeline.captions
        : measuredLessonCues((lesson.content_json as any)?.film);
  const captionsUrl = [
    interactiveVideo?.captionsUrl,
    (lesson.content_json as any)?.film?.captionsUrl,
    (lesson.content_json as any)?.film?.sceneData?.captionUrl,
    experience?.film?.captionsUrl,
    experience?.film?.sceneData?.captionUrl,
    experience?.media?.caption_url,
  ].find((value): value is string => typeof value === 'string' && /^https:\/\//.test(value));
  // Prefer the authored reading-guide deck whenever the lesson carries an
  // experience; the raw-HTML deck is only the fallback for lessons with no
  // compiled experience yet.
  const hasReadingGuide =
    Array.isArray(experience?.readingGuide?.sections) &&
    experience.readingGuide.sections.length > 0;
  const fallbackSlides = hasReadingGuide
    ? teachingSlidesFromExperience(lesson.title, lessonHtml, experience)
    : course.id === BOOKKEEPING_COURSE_ID
      ? completeTeachingSlides(lesson.title, lessonHtml)
      : teachingSlidesFromExperience(lesson.title, lessonHtml, experience);
  // Phase 2 teaching deck: when the lesson's authored parts yield a worked
  // example and a guided walkthrough, the player presents the Phase 1
  // assembler's teaching sequence (explain → worked example → guided
  // walkthrough → knowledge check → recap) instead of body-split slides.
  // Otherwise the existing slides above remain, unchanged. Presentation only —
  // no progress, completion, or workbook state is touched here.
  const slides = teachingDeckOrFallback(
    { experience, title: lesson.title, objectives, quizQuestions: questions },
    fallbackSlides,
  );
  const videoConfig =
    lesson.video_config && typeof lesson.video_config === 'object'
      ? (lesson.video_config as Record<string, unknown>)
      : {};
  const assignedInstructor = getInstructorForCourse(course.title);
  const instructorName =
    typeof videoConfig.instructor === 'string' ? videoConfig.instructor : assignedInstructor.name;
  const instructorImage =
    typeof videoConfig.instructor_avatar === 'string'
      ? videoConfig.instructor_avatar
      : assignedInstructor.avatar;
  const bookkeepingTeachingLabel = lesson.video_url ? '1. Lesson video' : '1. Instructor lesson';
  const lessonType = String(lesson.lesson_type ?? 'lesson');
  const passingScore = Number(lesson.passing_score ?? 80);
  const moduleOrder = Number(moduleRow?.order_index ?? 1);

  const bookkeepingMedia = lesson.video_url ? 'Lesson video' : 'Narrated slides';
  const lessonHeader = (
    <header className="border-b border-slate-200 bg-white">
      <div className={`${lessonWidth} px-4 py-6 sm:px-6`}>
        <a
          href={`/lms/courses/${course.id}`}
          className="inline-flex items-center gap-2 text-sm font-bold text-cyan-800 hover:underline"
        >
          <ArrowLeft className="h-4 w-4" /> Back to {course.title}
        </a>
        <p className="mt-5 text-xs font-bold uppercase tracking-[0.16em] text-slate-600">
          {lessonType === 'exam'
            ? 'Final Exam'
            : lessonType === 'checkpoint'
              ? 'Module Checkpoint'
              : 'RTI Lesson'}
        </p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight">{lesson.title}</h1>
        <div className="mt-4 flex flex-wrap gap-3 text-sm font-bold text-slate-700">
          <span className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-2">
            <Clock3 className="h-4 w-4" /> {Number(lesson.duration_minutes ?? 0)} min
          </span>
          <span className="inline-flex items-center gap-2 rounded-full bg-cyan-100 px-3 py-2 text-cyan-900">
            <Video className="h-4 w-4" />{' '}
            {lesson.video_url ? 'Instructor video' : 'Interactive instructor'}
          </span>
          {questions.length ? (
            <span className="inline-flex items-center gap-2 rounded-full bg-emerald-100 px-3 py-2 text-emerald-900">
              <CheckCircle2 className="h-4 w-4" /> {questions.length} knowledge checks
            </span>
          ) : null}
          {questions.length && ['checkpoint', 'quiz', 'exam'].includes(lessonType) ? (
            <span className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-2">
              {/* Dec 7, 2026 (T4): the passing rule was stated NOWHERE on
                  the landing page — the one real rule lived inside a video
                  slide. Show the threshold the server actually enforces:
                  the lesson's configured passing_score, else the platform
                  default the checkpoint API applies (80%). */}
              Passing score: {passingScore}%{lesson.passing_score == null ? ' (platform default)' : ''}
            </span>
          ) : null}
        </div>
      </div>
    </header>
  );

  let workbookUnavailable = false;
  const lessonWorkbook = await loadLessonWorkbook(db, course.id, lesson.id, user?.id, preview.active, requestedSection)
    .catch(() => {
      workbookUnavailable = true;
      return null;
    });
  const workbookTarget = lessonWorkbook?.workbook.slug === BARBER_WORKBOOK_SLUG && requestedSection
    ? workbookInstructionAnchor(requestedSection) : 'lesson-workbook';
  const replacement = await loadCourseReplacement(db, course.id);
  const [savedAssessment, savedCompletion] =
    !preview.active && user
      ? await Promise.all([
          db
            .from('checkpoint_scores')
            .select('score')
            .eq('user_id', user.id)
            .eq('course_id', course.id)
            .eq('lesson_id', lesson.id)
            .eq('passed', true)
            .order('score', { ascending: false })
            .limit(1)
            .maybeSingle(),
          db
            .from('lesson_progress')
            .select('completed')
            .eq('user_id', user.id)
            .eq('course_id', course.id)
            .eq('lesson_id', lesson.id)
            .maybeSingle(),
        ])
      : [
          { data: null, error: null },
          { data: null, error: null },
        ];
  if (savedAssessment.error || savedCompletion.error)
    throw new Error('Saved lesson progress could not be loaded.');
  const hvacLearner = course.id === HVAC_COURSE_ID && !preview.active && !instructorDemoRef && Boolean(user);
  const showRefrigerationPilot = hvacLearner && hvacSimulation?.chapter === 5 && Boolean(lesson.video_url);
  const completedProgress = hvacLearner && user && lessonList.length
    ? await db.from('lesson_progress').select('lesson_id')
      .eq('course_id', course.id).eq('user_id', user.id).eq('completed', true)
      .in('lesson_id', lessonList.map(item => item.id))
    : null;
  const completedCount = completedProgress && !completedProgress.error
    ? new Set((completedProgress.data ?? []).map(row => row.lesson_id)).size : null;
  return (
    <LessonFocusShell header={lessonHeader}>
      <TheoryWindowBoundary courseId={course.id} readOnly={preview.active}>
        <div className={`${lessonWidth} space-y-6 px-4 py-8 sm:px-6`}>
          {preview.active ? (
            <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm font-semibold text-slate-700">
              Administrator lesson view · Full content, playback and assessment inspection
            </div>
          ) : null}
          {instructorDemoRef ? (
            <div className="rounded-xl border border-amber-300 bg-amber-100 p-4 text-sm font-bold text-amber-950">
              Licensed instructor demonstration view · Ref {instructorDemoRef} · Elevate proprietary
              curriculum — for assigned teaching only. Do not copy, redistribute, or share.
            </div>
          ) : null}
          {replacement ? <ReplacedCourseBanner replacement={replacement} /> : null}
          {course.id === BOOKKEEPING_COURSE_ID && !preview.active ? (
            <div id="theory-timeclock-slot" className="my-4" />
          ) : null}
          {course.id === BOOKKEEPING_COURSE_ID ? (
            <p className="rounded-xl border border-teal-300 bg-teal-50 p-4 leading-relaxed">
              Start your theory timeclock when prompted. Use {bookkeepingTeachingLabel} to study, then 2.
              Reading &amp; workbook to read, write, save, and complete the lesson assessment. You
              can switch views without losing your writing.
            </p>
          ) : null}
          {completedCount !== null && (
            <p role="status" className="rounded-xl border border-teal-200 bg-teal-50 p-3 text-sm font-semibold text-teal-950">
              Course progress: {completedCount} of {lessonList.length} lessons complete ({Math.round((completedCount / lessonList.length) * 100)}%).
            </p>
          )}
          <LearningWorkspace
            completionFragment={hvacLearner ? 'lesson-completion' : undefined}
            activityFragment={hasHvacSimulation ? 'hvac-simulation' : lessonWorkbook ? workbookTarget : undefined}
            workbookFragment={showRefrigerationPilot && lessonWorkbook ? 'hvac-pilot-workbook' : undefined}
            videoFirst={course.id === HVAC_COURSE_ID && Boolean(lesson.video_url)}
            initialView={
              requestedSection && lessonWorkbook ? 'instructions' :
              lessonActivityView(requestedActivity) ?? (
              handsOnClockOnly || course.id === BOOKKEEPING_COURSE_ID ||
              (course.id === HVAC_COURSE_ID && lesson.video_url) ? 'preview' : 'split')
            }
            instructionLabel={
              course.id === BOOKKEEPING_COURSE_ID
                ? '2. Reading & workbook'
                : 'Workbook & lesson activities'
            }
            previewLabel={
              course.id === BOOKKEEPING_COURSE_ID ? bookkeepingTeachingLabel : 'Theory lesson & video'
            }
            instructions={
              <>
                <LessonPicker courseId={course.id} lessonId={lesson.id} lessons={lessonList} />
                {hasHvacSimulation && !preview.active && !showRefrigerationPilot ? (
                  <a
                    href="#hvac-simulation"
                    className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-cyan-800 px-5 py-3 text-base font-bold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-800"
                  >
                    Open this lesson’s interactive simulation
                  </a>
                ) : null}
                {hasHvac3dLab && !preview.active ? (
                  <a
                    href="#hvac-3d-lab"
                    className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-cyan-800 px-5 py-3 text-base font-bold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-800"
                  >
                    Open this lesson’s hands-on 3D lab
                  </a>
                ) : null}
                {hvac3dMount && !preview.active ? (
                  <a
                    href="#hvac-3d-exercise"
                    className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-orange-700 px-5 py-3 text-base font-bold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-700"
                  >
                    Open this lesson’s hands-on 3D exercise
                  </a>
                ) : null}
                {handsOnClockOnly ? (
                  <p className="mt-3 rounded-xl bg-amber-50 p-4 font-bold text-amber-950">
                    Use the timeclock only for supervised hands-on training. Online theory and
                    workbook study do not require clocking in. Your lesson progress saves
                    separately.{' '}
                    <a href="/lms/attendance" className="underline">
                      Open hands-on attendance
                    </a>
                  </p>
                ) : !preview.active && course.id !== BOOKKEEPING_COURSE_ID ? (
                  <div id="theory-timeclock-slot" className="mt-4" />
                ) : preview.active ? (
                  <p className="mt-3 rounded-xl bg-amber-50 p-4 font-bold text-amber-950">
                    Theory Timeclock — Start and Stop are available in the learner's own lesson
                    session. Administrator review does not start a learner timeclock.
                  </p>
                ) : null}
                {objectives.length ? (
                  <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                    <h2 className="flex items-center gap-2 text-xl font-extrabold">
                      <BookOpen className="h-5 w-5 text-cyan-700" /> Learning objectives
                    </h2>
                    <ul className="mt-4 space-y-2 text-base font-medium leading-7 text-slate-800">
                      {objectives.map((objective, index) => (
                        <li key={index} className="flex gap-3">
                          <span className="font-extrabold text-cyan-700">•</span>
                          <span>{String(objective)}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
                {lessonHtml ? (
                  <section
                    id="lesson-reading"
                    className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
                  >
                    <h2 className="text-xl font-bold text-slate-950">Lesson reading</h2>
                    <p className="mt-1 text-sm text-slate-600">
                      Read the instructions here, then complete the activities below.
                    </p>
                    <div
                      role="region"
                      aria-label="Lesson reading text"
                      tabIndex={0}
                      className="prose prose-slate mt-4 max-w-none prose-headings:font-extrabold prose-p:font-medium prose-p:leading-7 prose-li:font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-700"
                      dangerouslySetInnerHTML={{ __html: sanitizeLessonHtml(lessonHtml) }}
                    />
                  </section>
                ) : (
                  <section className="rounded-xl border border-amber-200 bg-amber-50 p-5 font-semibold text-amber-950">
                    Lesson content is not available. Contact your instructor before marking this
                    lesson complete.
                  </section>
                )}
                {hasHvacSimulation && !preview.active ? (
                  <HvacCourseSimulation key={lesson.id} courseId={course.id} lessonId={lesson.id} />
                ) : null}
                {hasHvac3dLab && !preview.active ? (
                  <Hvac3dLab key={`3d-${lesson.id}`} courseId={course.id} lessonId={lesson.id} />
                ) : null}
                {hvac3dMount && !preview.active ? (
                  <Hvac3dGuidedExercise
                    key={`hvac-3d-${lesson.id}`}
                    courseId={course.id}
                    lessonId={lesson.id}
                    simulationId={hvac3dMount.simulationId}
                    sceneId={hvac3dMount.sceneId}
                  />
                ) : null}
                {workbookUnavailable && (
                  <p role="status" className="rounded-xl border border-amber-400 bg-amber-50 p-4">
                    The workbook could not be loaded. You can continue studying this lesson. Reload to try the workbook again.
                  </p>
                )}
                {lessonWorkbook && (showRefrigerationPilot ? (
                  <div id="hvac-pilot-workbook" className="scroll-mt-24">
                    <LessonWorkbook
                      key={`${lesson.id}:${lessonWorkbook.workbook.id}`}
                      {...lessonWorkbook}
                      requestedSection={requestedSection}
                    />
                  </div>
                ) : (
                  <LessonWorkbook
                    key={`${lesson.id}:${lessonWorkbook.workbook.id}`}
                    {...lessonWorkbook}
                    requestedSection={requestedSection}
                  />
                ))}
                {previewManufacturingSimulation ? (
                  <ManufacturingSimulation
                    simulation={publicManufacturingSimulation(previewManufacturingSimulation)}
                    readOnlyPreviewSpec={previewManufacturingSimulation}
                    courseId={course.id}
                    lessonId={lesson.id}
                    interactionId={`${lesson.slug}-manufacturing`}
                  />
                ) : null}
                <WorkbookLessonInstruction resources={lesson.resources} courseId={course.id} lessonId={lesson.id} />
                <LessonResources resources={[
                  ...(Array.isArray(lesson.resources) ? lesson.resources : []),
                  ...(Array.isArray(experience?.resources) ? experience.resources : []),
                ]} />
                {keyTerms.length ? (
                  <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                    <h2 className="text-xl font-extrabold">Key terms</h2>
                    <dl className="mt-4 space-y-4">
                      {keyTerms.map((term, index) => (
                        <div key={index} className="rounded-xl bg-slate-100 p-4 text-slate-800">
                          <dt className="font-bold">{term.term}</dt>
                          {term.definition ? (
                            <dd className="mt-2 leading-relaxed break-words">{term.definition}</dd>
                          ) : null}
                        </div>
                      ))}
                    </dl>
                  </section>
                ) : null}
                {preview.active ? (
                  <>
                  <LessonSceneReview lessonId={lesson.id} timeline={instructionalTimeline} hasVideo={Boolean(lesson.video_url)} />
                  <section
                    id="lesson-completion"
                    className="rounded-2xl border border-amber-300 bg-amber-50 p-6"
                  >
                    <h2 className="text-xl font-bold">Assessment and completion review</h2>
                    <p className="mt-2">
                      Inspect every saved question and answer below. Administrator review does not
                      award learner hours, assessment results or completion.
                    </p>
                    <div className="mt-4 space-y-4">
                      {questions.map((question: any, index: number) => (
                        <article
                          key={question.id || index}
                          className="rounded-xl border border-slate-200 bg-white p-4"
                        >
                          <h3 className="font-bold">
                            {index + 1}.{' '}
                            {question.question || question.question_text || question.prompt}
                          </h3>
                          <ol className="mt-3 list-[upper-alpha] space-y-2 pl-6">
                            {(question.options || question.choices || []).map(
                              (option: any, optionIndex: number) => (
                                <li key={optionIndex}>
                                  {typeof option === 'string'
                                    ? stripStoredOptionPrefix(option, optionIndex)
                                    : option.text || option.label || JSON.stringify(option)}
                                </li>
                              ),
                            )}
                          </ol>
                          <details className="mt-3">
                            <summary className="cursor-pointer font-bold">
                              Inspect saved answer and rationale
                            </summary>
                            {/* Dec 7, 2026 (T7): this rendered the answer key
                                as raw JSON. Format it as a readable review
                                (admin preview only — this section renders
                                only in the administrator branch). */}
                            <div className="mt-2 space-y-1 text-sm">
                              <p>
                                <span className="font-bold">Correct answer: </span>
                                {(() => {
                                  const rawAnswer =
                                    question.correctAnswer ??
                                    question.correct_answer ??
                                    question.correct ??
                                    question.answer;
                                  const options = (question.options || question.choices || []) as any[];
                                  const index =
                                    typeof rawAnswer === 'number'
                                      ? rawAnswer
                                      : typeof rawAnswer === 'string' && /^[A-D]$/i.test(rawAnswer.trim())
                                        ? rawAnswer.trim().toUpperCase().charCodeAt(0) - 65
                                        : typeof rawAnswer === 'string' && /^\d+$/.test(rawAnswer.trim())
                                          ? Number(rawAnswer.trim())
                                          : -1;
                                  if (index >= 0 && options[index] != null) {
                                    const option = options[index];
                                    return `${String.fromCharCode(65 + index)}. ${typeof option === 'string' ? option : option.text || option.label || ''}`;
                                  }
                                  return rawAnswer != null ? String(rawAnswer) : 'No answer key saved';
                                })()}
                              </p>
                              <p>
                                <span className="font-bold">Rationale: </span>
                                {question.explanation ?? question.rationale ?? 'No rationale saved'}
                              </p>
                            </div>
                          </details>
                        </article>
                      ))}
                      {!questions.length && (
                        <p>No assessment questions have been saved for this lesson yet.</p>
                      )}
                    </div>
                    <a
                      href={`https://admin.elevateforhumanity.org/studio/courses?courseId=${course.id}&tab=ultimate`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-cyan-800 px-4 py-3 font-bold text-white"
                    >
                      Edit and manage this course in Studio
                    </a>
                  </section>
                  </>
                ) : (
                  <>
                    <InteractiveLessonExperience
                      courseId={course.id}
                      lessonSlug={lesson.slug}
                      lessonId={lesson.id}
                      showResources={false}
                      workbookHref={lessonWorkbook ? `#${workbookTarget}` : undefined}
                    />
                    {instructorDemoRef ? null : (
                      <LessonProgressClient
                        key={lesson.id}
                        timeLimitMinutes={Number((lesson.content_json as any)?.readinessPolicy?.durationMinutes) || null}
                        savedPassingScore={savedAssessment.data?.score ?? null}
                        initiallyCompleted={savedCompletion.data?.completed === true}
                        continueAfterSave={hvacLearner ? {
                          href: next ? `/lms/courses/${course.id}/lessons/${next.id}` : `/lms/courses/${course.id}`,
                          label: next ? 'Next lesson' : 'Return to course',
                        } : undefined}
                        theoryClockEnabled={theoryClockApplies}
                        courseId={course.id}
                        lessonId={lesson.id}
                        lessonType={lessonType}
                        moduleOrder={moduleOrder}
                        passingScore={passingScore}
                        questions={questions.map((question: any, index: number) => ({
                          id: question.id || `q-${index + 1}`,
                          question: question.question || question.question_text || question.prompt,
                          options: question.options || question.choices || [],
                        }))}
                      />
                    )}
                  </>
                )}
                <nav className="flex flex-col justify-between gap-3 border-t border-slate-200 pt-6 sm:flex-row">
                  {previous ? (
                    <a
                      href={`/lms/courses/${course.id}/lessons/${previous.id}`}
                      className="rounded-lg border border-slate-300 bg-white px-5 py-3 font-bold text-slate-900 hover:bg-slate-100"
                    >
                      ← {previous.title}
                    </a>
                  ) : (
                    <span />
                  )}
                  {hvacLearner ? null : next ? (
                    <a
                      href={`/lms/courses/${course.id}/lessons/${next.id}`}
                      className="rounded-lg bg-cyan-700 px-5 py-3 text-right font-bold text-white hover:bg-cyan-800"
                    >
                      {next.title} →
                    </a>
                  ) : (
                    <a
                      href={`/lms/courses/${course.id}`}
                      className="rounded-lg bg-cyan-700 px-5 py-3 font-bold text-white hover:bg-cyan-800"
                    >
                      Return to course
                    </a>
                  )}
                </nav>{' '}
              </>
            }
            preview={
              <>
                {!lesson.video_url ? (
                  <AITeachingPlayer
                    courseTitle={course.title}
                    lessonTitle={lesson.title}
                    instructorName={instructorName}
                    instructorImage={instructorImage}
                    visualImage={lessonVisual?.asset_url ?? lessonVisual?.poster_url ?? undefined}
                    slides={slides}
                    continueHref="#lesson-completion"
                  />
                ) : null}

                {lesson.video_url && course.id === BOOKKEEPING_COURSE_ID ? (
                  <details className="rounded-xl border border-slate-300 bg-white p-4">
                    <summary className="min-h-12 cursor-pointer font-bold">Listen to {instructorName} explain this lesson</summary>
                    <AITeachingPlayer courseTitle={course.title} lessonTitle={lesson.title}
                      instructorName={instructorName} instructorImage={instructorImage}
                      visualImage={lessonVisual?.asset_url ?? lessonVisual?.poster_url ?? undefined}
                      slides={slides} continueHref="#lesson-completion" />
                  </details>
                ) : null}
                {lesson.video_url ? (
                  <section
                    aria-label="Instructional lesson video"
                    className="overflow-hidden rounded-3xl border border-neutral-700 bg-neutral-900 shadow-lg"
                  >
                    <div className={course.id === HVAC_COURSE_ID ? 'min-w-0' : 'p-3'}>
                      <LessonVideoCompletion
                        initiallyCompleted={savedCompletion.data?.completed === true}
                        simpleControls={course.id === HVAC_COURSE_ID}
                        videoUrl={managedLessonPlaybackUrl(lesson.video_url, course.id, lesson.id)}
                        title={lesson.title}
                        lessonId={lesson.id}
                        courseId={course.id}
                        checkpoints={videoCheckpoints}
                        transcript={videoTranscript}
                        captionsUrl={
                          captionsUrl &&
                          managedLessonPlaybackUrl(captionsUrl, course.id, lesson.id) !==
                            captionsUrl
                            ? `/api/courses/${course.id}/lessons/${lesson.id}/playback?asset=captions`
                            : captionsUrl
                        }
                        adminReview={preview.active}
                        readOnly={preview.active}
                        learnerId={preview.active ? undefined : user?.id}
                      />
                    </div>
                  </section>
                ) : null}
                {showRefrigerationPilot && (
                  <div className="space-y-2">
                    <p className="text-sm text-slate-700">
                      Watch the video, try reading the virtual manifold, then finish your workbook.
                      The simulation is practice and does not change your course grade.
                    </p>
                    <a href="#hvac-simulation" className="inline-flex min-h-12 items-center rounded-xl bg-teal-800 px-4 py-3 font-semibold text-white">
                      Try it: Virtual manifold
                    </a>
                  </div>
                )}
                {showRefrigerationPilot && lessonWorkbook && (
                  <a href="#hvac-pilot-workbook" className="inline-flex min-h-12 items-center rounded-xl border border-teal-700 px-4 py-3 font-semibold text-teal-950 underline">
                    Open workbook
                  </a>
                )}
                {hvacLearner && (
                  <a href="#lesson-completion" className="inline-flex min-h-12 items-center rounded-xl border border-teal-700 px-4 py-3 font-semibold text-teal-950 underline">
                    {savedCompletion.data?.completed === true ? 'View saved progress and continue' : 'Go to Save & continue'}
                  </a>
                )}
                {lessonVisual?.media_type === 'image' ? (
                  <details className="rounded-xl border border-slate-200 bg-white p-3">
                    <summary className="cursor-pointer font-bold">Lesson reference image</summary>
                    {lessonVisual?.media_type === 'image' ? (
                      <figure className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-lg">
                        <img
                          src={lessonVisual.asset_url}
                          alt={lessonVisual.alt_text || lesson.title}
                          className="h-40 w-full object-contain bg-slate-50 sm:h-48"
                        />
                        {lessonVisual.caption ? (
                          <figcaption className="border-t border-slate-200 px-5 py-3 text-sm font-semibold text-slate-700">
                            {lessonVisual.caption}
                          </figcaption>
                        ) : null}
                      </figure>
                    ) : null}
                  </details>
                ) : null}
              </>
            }
          />
          {/* Chapter equipment exploration is a lesson-level activity, not a
              workbook-panel fragment: it must stay mounted and visible in
              every LearningWorkspace view. Inside the instructions fragment
              it was display:none whenever the video-first workspace opened
              in the preview view, so learners (and the live-lesson
              acceptance) never saw the chapter's hands-on 3D exploration. */}
          <HvacChapterEquipmentScenes key={`equipment-${lesson.id}`} courseId={course.id} lessonId={lesson.id} visible={true} />
        </div>
      </TheoryWindowBoundary>
    </LessonFocusShell>
  );
}
