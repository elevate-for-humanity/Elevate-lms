/**
 * Canonical LMS learner interaction endpoint.
 * Reads authored lesson experiences from course_lessons.content_json first.
 * Falls back to optional blueprint interaction specifications.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth } from '@/lib/auth/requireAuth';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { assertLessonAccess, accessErrorResponse } from '@/lib/lms/access-control';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import {
  resolveLessonMasteryPolicy,
  resolveStoredLessonExperience,
} from '@/lib/course-factory/mastery-policy';
import {
  buildLessonLearningObjects,
  type LearningObject,
} from '@/lib/course-factory/learning-objects';
import {
  rotateKnowledgeChecks,
  rotateOptionOrder,
} from '@/lib/course-factory/knowledge-check-rotation';
import {
  evaluateManufacturingSimulation,
  parseManufacturingSimulation,
  publicManufacturingSimulation,
} from '@/lib/lms/manufacturing-simulation';
import {
  loadManufacturingSimulationSpec,
  loadManufacturingSimulationProgress,
} from '@/lib/lms/manufacturing-simulation-store';
import {
  scoreManifoldGaugeAttempt,
  type ManifoldGaugeSimulationConfig,
} from '@/lib/lms/manifold-gauge-simulation';
import {
  FORKLIFT_SIMULATOR_KEY,
  scoreForkliftAttempt,
  type ForkliftSimulationConfig,
} from '@/lib/lms/forklift-simulation';
import {
  SCENARIO_SIMULATOR_KEY,
  scoreScenarioAttempt,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';
import {
  BEAUTY_STATION_SIMULATOR_KEY,
  scoreBeautyStationAttempt,
  type BeautyStationSimulationConfig,
} from '@/lib/lms/beauty-station-simulation';
import {
  GuidedPracticeAttemptSchema,
  experienceToGuidedPracticeInteractions,
  guidedPracticeInteractionId,
  scoreGuidedPracticeAttempt,
  type GuidedPracticeAttempt,
} from '@/lib/lms/guided-practice';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function privateJson(body: unknown, init?: ResponseInit) {
  const headers = new Headers(init?.headers);
  headers.set('Cache-Control', 'private, no-store');
  headers.set('Referrer-Policy', 'no-referrer');
  return NextResponse.json(body, { ...init, headers });
}

async function authorizeLesson(request: Request, userId: string, lessonId: string) {
  const limited = await applyRateLimit(request, 'api', { key: `lesson-interactions:${userId}` });
  if (limited) {
    limited.headers.set('Cache-Control', 'private, no-store');
    return limited;
  }
  try {
    await assertLessonAccess(userId, lessonId);
    return null;
  } catch (error) {
    const denied = accessErrorResponse(error);
    return privateJson(denied.body, { status: denied.status });
  }
}

const AttemptSchema = z.object({
  courseId: z.string().uuid(),
  lessonId: z.string().uuid(),
  interactionId: z.string().min(1).max(240),
  interactionType: z.enum(['knowledge-check', 'scenario', 'case-study', 'simulation']),
  responses: z.array(z.number().int().nonnegative()).min(1).max(50),
});

const LearningObjectCompletionSchema = z.object({
  courseId: z.string().uuid(),
  lessonId: z.string().uuid(),
  learningObjectId: z.string().min(1).max(300),
});

const ManufacturingAttemptSchema = z
  .object({
    courseId: z.string().uuid(),
    lessonId: z.string().uuid(),
    interactionId: z.string().min(1).max(240),
    interactionType: z.literal('manufacturing-simulation'),
    responses: z
      .record(
        z.string().min(1).max(150),
        z.union([
          z.string().min(1).max(150),
          z.number().finite(),
          z.array(z.string().min(1).max(150)).min(2).max(30),
        ]),
      )
      .refine(
        (responses) => Object.keys(responses).length > 0 && Object.keys(responses).length <= 50,
      ),
  })
  .strict();

export async function GET(request: NextRequest) {
  const { user, error: authError } = await requireAuth(request);
  if (authError || !user) return privateJson({ error: 'Unauthorized' }, { status: 401 });
  const courseId = request.nextUrl.searchParams.get('courseId');
  const lessonId = request.nextUrl.searchParams.get('lessonId');
  if (!courseId || !lessonId)
    return privateJson({ error: 'courseId and lessonId required' }, { status: 400 });

  const denied = await authorizeLesson(request, user.id, lessonId);
  if (denied) return denied;

  try {
    const db = await createClient();
    const { data: lesson, error: lessonError } = await db
      .from('course_lessons')
      .select(
        'id,slug,title,course_id,module_id,content_json,content,quiz_questions,activities,video_url',
      )
      .eq('id', lessonId)
      .eq('course_id', courseId)
      .maybeSingle();
    if (lessonError) throw lessonError;
    if (!lesson) return privateJson({ error: 'Lesson not found' }, { status: 404 });

    const lessonSlug = lesson.slug;
    const contentJson =
      lesson.content_json && typeof lesson.content_json === 'object'
        ? (lesson.content_json as Record<string, any>)
        : {};
    let authored = resolveStoredLessonExperience(contentJson, lesson.content);
    // Interaction-specific persistence is optional; lesson completion remains canonical.
    // Do not fail the entire lesson when the optional interaction_progress table is absent.
    let progressRows: Array<Record<string, any>> = [];
    const { data: progress, error: progressError } = await db
      .from('interaction_progress')
      .select('*')
      .eq('learner_id', user.id)
      .eq('course_id', courseId)
      .eq('lesson_id', lessonId)
      .eq('lesson_slug', lessonSlug);
    if (!progressError && progress) {
      // Generic learner-editable rows cannot establish a graded simulation attempt.
      progressRows = progress.filter((row) => row.interaction_id !== `${lessonSlug}-manufacturing`);
    }

    if (authored && Object.keys(authored).length > 0) {
      let manufacturing = null;
      if (authored.manufacturingSimulation !== undefined) {
        const privateDb = await requireAdminClient();
        manufacturing = await loadManufacturingSimulationSpec(
          privateDb, courseId, lessonId, authored.manufacturingSimulation,
        );
        const saved = await loadManufacturingSimulationProgress(
          privateDb, user.id, courseId, lessonId, `${lessonSlug}-manufacturing`, manufacturing.gradingKeyId!,
        );
        if (saved) progressRows.push(saved);
        authored = { ...authored, manufacturingSimulation: manufacturing };
      }
      const interactions = experienceToInteractions(lessonSlug, authored, progressRows);
      const storedObjects = Array.isArray(contentJson.learning_objects)
        ? (contentJson.learning_objects as LearningObject[])
        : buildLessonLearningObjects({
            slug: lessonSlug,
            videoUrl: lesson.video_url,
            quizQuestions: lesson.quiz_questions,
            experience: authored,
          });
      const completedIds = new Set(
        progressRows.filter((row) => row.completed).map((row) => String(row.interaction_id)),
      );
      const learningObjects = storedObjects.map((object) => ({
        ...object,
        completed: completedIds.has(object.id),
      }));
      return privateJson({
        success: true,
        source: 'lesson-experience',
        lessonSlug,
        learningObjects,
        interactions,
        flashcards: Array.isArray(authored.flashcards) ? authored.flashcards : [],
        narrationScript: authored.narrationScript ?? null,
        visualPrompt: authored.visualPrompt ?? null,
        practicalTask: authored.practicalTask ?? null,
        interactiveVideo: authored.interactiveVideo ?? null,
        instructionalTimeline: authored.instructionalTimeline ?? null,
        experience: manufacturing
          ? { ...authored, manufacturingSimulation: publicManufacturingSimulation(manufacturing) }
          : authored,
        masteryPolicy: resolveLessonMasteryPolicy(authored),
        meta: {
          totalInteractions: interactions.length,
          completedInteractions: interactions.filter((i) => i.completed).length,
        },
      });
    }

    return privateJson({
      success: true,
      source: 'none',
      lessonSlug,
      interactions: [],
      flashcards: [],
    });
  } catch (error) {
    console.error('[learner/interactions]', error);
    return privateJson({ error: 'Failed to load interactions' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const { user, error: authError } = await requireAuth(request);
  if (authError || !user) return privateJson({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  if (body?.interactionType === 'manufacturing-simulation') {
    const parsedSimulation = ManufacturingAttemptSchema.safeParse(body);
    if (!parsedSimulation.success)
      return privateJson({ error: 'Invalid virtual practice attempt' }, { status: 400 });
    const denied = await authorizeLesson(request, user.id, parsedSimulation.data.lessonId);
    if (denied) return denied;
    return saveManufacturingAttempt(user.id, parsedSimulation.data);
  }
  if (body?.interactionType === 'guided-practice') {
    // Guided practice carries free-text step entries, not the numeric
    // responses AttemptSchema scores, so it has its own schema and saver —
    // still on this endpoint and into the same interaction_progress table.
    const parsedGuidedPractice = GuidedPracticeAttemptSchema.safeParse(body);
    if (!parsedGuidedPractice.success)
      return privateJson({ error: 'Invalid guided practice submission' }, { status: 400 });
    const denied = await authorizeLesson(request, user.id, parsedGuidedPractice.data.lessonId);
    if (denied) return denied;
    return saveGuidedPracticeAttempt(user.id, parsedGuidedPractice.data);
  }
  const objectCompletion = LearningObjectCompletionSchema.safeParse(body);
  if (objectCompletion.success) {
    const denied = await authorizeLesson(request, user.id, objectCompletion.data.lessonId);
    if (denied) return denied;
    return completeLearningObject(user.id, objectCompletion.data);
  }
  const parsed = AttemptSchema.safeParse(body);
  if (!parsed.success) {
    return privateJson({ error: 'Invalid interaction attempt' }, { status: 400 });
  }

  const { courseId, lessonId, interactionId, interactionType, responses } = parsed.data;
  const denied = await authorizeLesson(request, user.id, lessonId);
  if (denied) return denied;

  try {
    const db = await createClient();
    const { data: lesson, error: lessonError } = await db
      .from('course_lessons')
      .select('id,slug,title,course_id,content_json,content,quiz_questions,activities,video_url')
      .eq('id', lessonId)
      .eq('course_id', courseId)
      .maybeSingle();

    if (lessonError) throw lessonError;
    if (!lesson) return privateJson({ error: 'Lesson not found' }, { status: 404 });

    const contentJson =
      lesson.content_json && typeof lesson.content_json === 'object'
        ? (lesson.content_json as Record<string, any>)
        : {};
    const experience = resolveStoredLessonExperience(contentJson, lesson.content);
    if (!experience) {
      return privateJson(
        { error: 'This lesson has not passed the interactive Course Builder gate' },
        { status: 409 },
      );
    }

    const expectedId =
      interactionType === 'knowledge-check'
        ? interactionId === `${lesson.slug}-reassessment` &&
          Array.isArray(experience.reassessment) &&
          experience.reassessment.length
          ? `${lesson.slug}-reassessment`
          : `${lesson.slug}-kc`
        : interactionType === 'case-study'
          ? `${lesson.slug}-case`
          : interactionType === 'simulation'
            ? `${lesson.slug}-simulation`
            : `${lesson.slug}-scenario`;
    if (interactionId !== expectedId) {
      return privateJson({ error: 'Interaction does not belong to this lesson' }, { status: 400 });
    }

    // The learner answered the rotated presentation served by GET for this
    // attempt count, so scoring must apply the identical rotation before
    // comparing responses — otherwise a retake's answers would be graded
    // against the canonical order the learner never saw.
    const { data: current } = await db
      .from('interaction_progress')
      .select('attempts')
      .eq('learner_id', user.id)
      .eq('lesson_id', lessonId)
      .eq('interaction_id', interactionId)
      .maybeSingle();
    const attemptsSoFar = Number(current?.attempts ?? 0);

    let scoringExperience = experience;
    if (interactionType === 'knowledge-check') {
      const source =
        interactionId === `${lesson.slug}-reassessment`
          ? { ...experience, knowledgeChecks: experience.reassessment }
          : experience;
      scoringExperience = {
        ...source,
        knowledgeChecks: rotateKnowledgeChecks(
          Array.isArray(source.knowledgeChecks) ? source.knowledgeChecks : [],
          attemptsSoFar,
          interactionId,
        ),
      };
    } else if (interactionType === 'scenario' || interactionType === 'case-study') {
      const activityKey = interactionType === 'case-study' ? 'caseStudy' : 'scenario';
      const activity = experience[activityKey];
      if (activity && Array.isArray(activity.options)) {
        scoringExperience = {
          ...experience,
          [activityKey]: {
            ...activity,
            options: rotateOptionOrder(activity.options, attemptsSoFar, interactionId),
          },
        };
      }
    }

    const scored = scoreAttempt(interactionType, responses, scoringExperience);
    if (!scored) {
      return privateJson({ error: 'Interaction is not configured for scoring' }, { status: 409 });
    }

    const now = new Date().toISOString();
    const row = {
      learner_id: user.id,
      course_id: courseId,
      lesson_id: lessonId,
      lesson_slug: lesson.slug,
      interaction_id: interactionId,
      interaction_type: interactionType,
      answers: responses,
      score: scored.score,
      completed: scored.completed,
      attempts: attemptsSoFar + 1,
      weak_objectives: scored.weakObjectives,
      feedback: scored.feedback,
      completed_at: scored.completed ? now : null,
      updated_at: now,
    };
    const { data: saved, error: saveError } = await db
      .from('interaction_progress')
      .upsert(row, { onConflict: 'learner_id,lesson_id,interaction_id' })
      .select('interaction_id,score,completed,attempts,weak_objectives,feedback,updated_at')
      .single();
    if (saveError) throw saveError;

    return privateJson({ success: true, attempt: saved });
  } catch (error) {
    console.error('[learner/interactions/attempt]', error);
    return privateJson({ error: 'Failed to save interaction attempt' }, { status: 500 });
  }
}

async function saveGuidedPracticeAttempt(learnerId: string, input: GuidedPracticeAttempt) {
  try {
    const db = await createClient();
    const { data: lesson, error: lessonError } = await db
      .from('course_lessons')
      .select('id,slug,course_id,content_json,content')
      .eq('id', input.lessonId)
      .eq('course_id', input.courseId)
      .maybeSingle();
    if (lessonError) throw lessonError;
    if (!lesson) return privateJson({ error: 'Lesson not found' }, { status: 404 });
    const experience = resolveStoredLessonExperience(lesson.content_json, lesson.content);
    const exercises = Array.isArray(experience?.exercises) ? experience.exercises : [];
    // The interaction must be one this lesson actually authors — the same
    // ownership check the numeric attempt path applies to its fixed ids.
    const exerciseIndex = exercises.findIndex(
      (exercise: Record<string, any>, index: number) =>
        exercise &&
        typeof exercise === 'object' &&
        guidedPracticeInteractionId(lesson.slug, exercise, index) === input.interactionId,
    );
    if (exerciseIndex < 0) {
      return privateJson(
        { error: 'Guided practice does not belong to this lesson' },
        { status: 400 },
      );
    }
    const exercise = exercises[exerciseIndex];
    // Completion-only scoring: submitted work in every step entry (and the
    // deliverable entry, when named) completes the practice. Drafts with
    // empty entries still save, they just do not complete it.
    const scored = scoreGuidedPracticeAttempt(input.responses, exercise);
    const { data: current } = await db
      .from('interaction_progress')
      .select('attempts')
      .eq('learner_id', learnerId)
      .eq('lesson_id', input.lessonId)
      .eq('interaction_id', input.interactionId)
      .maybeSingle();
    const now = new Date().toISOString();
    const { data: saved, error: saveError } = await db
      .from('interaction_progress')
      .upsert(
        {
          learner_id: learnerId,
          course_id: input.courseId,
          lesson_id: input.lessonId,
          lesson_slug: lesson.slug,
          interaction_id: input.interactionId,
          interaction_type: 'guided-practice',
          answers: input.responses,
          score: scored.score,
          completed: scored.completed,
          attempts: Number(current?.attempts ?? 0) + 1,
          weak_objectives: scored.weakObjectives,
          feedback: scored.feedback,
          completed_at: scored.completed ? now : null,
          updated_at: now,
        },
        { onConflict: 'learner_id,lesson_id,interaction_id' },
      )
      .select('interaction_id,score,completed,attempts,answers,weak_objectives,feedback,updated_at')
      .single();
    if (saveError) throw saveError;
    // Additive only: this writes a new interaction_progress row for the
    // exercise and never touches lesson completion, positions, or workbook
    // answers.
    return privateJson({ success: true, attempt: saved });
  } catch (error) {
    console.error('[learner/interactions/guided-practice]', error);
    return privateJson(
      { error: 'Guided practice could not be saved. Please retry.' },
      { status: 500 },
    );
  }
}

async function saveManufacturingAttempt(
  learnerId: string,
  input: z.infer<typeof ManufacturingAttemptSchema>,
) {
  try {
    const db = await createClient();
    const { data: lesson, error: lessonError } = await db
      .from('course_lessons')
      .select('id,slug,course_id,content_json,content')
      .eq('id', input.lessonId)
      .eq('course_id', input.courseId)
      .maybeSingle();
    if (lessonError) throw lessonError;
    if (!lesson) return privateJson({ error: 'Lesson not found' }, { status: 404 });
    const experience = resolveStoredLessonExperience(lesson.content_json, lesson.content);
    if (experience?.manufacturingSimulation === undefined)
      return privateJson(
        { error: 'This lesson has no verified virtual practice specification' },
        { status: 409 },
      );
    if (input.interactionId !== `${lesson.slug}-manufacturing`)
      return privateJson(
        { error: 'Virtual practice does not belong to this lesson' },
        { status: 400 },
      );
    const privateDb = await requireAdminClient();
    const spec = await loadManufacturingSimulationSpec(
      privateDb, input.courseId, input.lessonId, experience.manufacturingSimulation,
    );
    const scored = evaluateManufacturingSimulation(spec, input.responses);
    if (!scored)
      return privateJson(
        { error: 'Answer every task using the choices and units shown' },
        { status: 400 },
      );

    const { data: current, error: currentError } = await privateDb
      .from('manufacturing_simulation_progress')
      .select('attempts')
      .eq('learner_id', learnerId)
      .eq('lesson_id', input.lessonId)
      .eq('interaction_id', input.interactionId)
      .eq('spec_id', spec.gradingKeyId)
      .maybeSingle();
    if (currentError) throw currentError;
    const now = new Date().toISOString();
    const { data: saved, error: saveError } = await privateDb
      .from('manufacturing_simulation_progress')
      .upsert(
        {
          learner_id: learnerId,
          course_id: input.courseId,
          lesson_id: input.lessonId,
          spec_id: spec.gradingKeyId,
          lesson_slug: lesson.slug,
          interaction_id: input.interactionId,
          interaction_type: 'simulation',
          answers: input.responses,
          score: scored.score,
          completed: scored.completed,
          attempts: Number(current?.attempts ?? 0) + 1,
          weak_objectives: scored.weakObjectives,
          feedback: scored.feedback,
          completed_at: scored.completed ? now : null,
          updated_at: now,
        },
        { onConflict: 'learner_id,lesson_id,interaction_id,spec_id' },
      )
      .select('interaction_id,score,completed,attempts,answers,weak_objectives,feedback,updated_at')
      .single();
    if (saveError) throw saveError;
    // This endpoint writes practice only, never lesson completion, timeclock,
    // practical signoff, employer approval, or certification records.
    return privateJson({ success: true, attempt: saved });
  } catch (error) {
    console.error('[learner/interactions/manufacturing]', error);
    return privateJson(
      { error: 'Virtual practice could not be saved. Please retry.' },
      { status: 500 },
    );
  }
}

async function completeLearningObject(
  learnerId: string,
  input: z.infer<typeof LearningObjectCompletionSchema>,
) {
  try {
    const db = await createClient();
    const { data: lesson, error } = await db
      .from('course_lessons')
      .select('id,slug,title,course_id,content_json,content')
      .eq('id', input.lessonId)
      .eq('course_id', input.courseId)
      .maybeSingle();
    if (error) throw error;
    if (!lesson) return privateJson({ error: 'Lesson not found' }, { status: 404 });

    const contentJson = (lesson.content_json ?? {}) as Record<string, any>;
    const experience = resolveStoredLessonExperience(contentJson, lesson.content);
    if (!experience) return privateJson({ error: 'Lesson is not publishable' }, { status: 409 });
    const objects = Array.isArray(contentJson.learning_objects)
      ? (contentJson.learning_objects as LearningObject[])
      : buildLessonLearningObjects({
          slug: lesson.slug,
          experience,
        });
    const object = objects.find((item) => item.id === input.learningObjectId);
    if (!object) return privateJson({ error: 'Learning object not found' }, { status: 404 });
    if (!['view', 'conditional'].includes(object.completion)) {
      return privateJson(
        {
          error: 'This object must be completed through its assessment, submission, or media flow',
        },
        { status: 409 },
      );
    }
    const now = new Date().toISOString();
    const { data: saved, error: saveError } = await db
      .from('interaction_progress')
      .upsert(
        {
          learner_id: learnerId,
          course_id: input.courseId,
          lesson_id: input.lessonId,
          lesson_slug: lesson.slug,
          interaction_id: object.id,
          interaction_type: 'learning-object',
          answers: [],
          score: null,
          completed: true,
          attempts: 1,
          weak_objectives: [],
          feedback: { completion: object.completion, source: object.source },
          completed_at: now,
          updated_at: now,
        },
        { onConflict: 'learner_id,lesson_id,interaction_id' },
      )
      .select('interaction_id,completed,updated_at')
      .single();
    if (saveError) throw saveError;
    return privateJson({ success: true, learningObject: saved });
  } catch (error) {
    console.error('[learner/interactions/learning-object]', error);
    return privateJson({ error: 'Failed to save learning-object progress' }, { status: 500 });
  }
}

function scoreAttempt(
  type: z.infer<typeof AttemptSchema>['interactionType'],
  responses: number[],
  experience: Record<string, any>,
): {
  score: number;
  completed: boolean;
  weakObjectives: string[];
  feedback: Record<string, unknown>;
} | null {
  if (type === 'simulation') {
    // Hands-on simulation modules (e.g. the manifold gauge charging lab,
    // the forklift inspection & load lab) carry their authored scenario
    // under experience.simulation and score with their own server-side
    // scorer at the lesson's mastery threshold.
    const config = experience.simulation as
      | ManifoldGaugeSimulationConfig
      | ForkliftSimulationConfig
      | ScenarioSimulationConfig
      | BeautyStationSimulationConfig
      | undefined;
    if (!config) return null;
    if (config.simulator === BEAUTY_STATION_SIMULATOR_KEY) {
      return scoreBeautyStationAttempt(
        config,
        responses,
        resolveLessonMasteryPolicy(experience).threshold,
      );
    }
    if (config.simulator === SCENARIO_SIMULATOR_KEY) {
      return scoreScenarioAttempt(
        config,
        responses,
        resolveLessonMasteryPolicy(experience).threshold,
      );
    }
    if (config.simulator === FORKLIFT_SIMULATOR_KEY) {
      return scoreForkliftAttempt(
        config,
        responses,
        resolveLessonMasteryPolicy(experience).threshold,
      );
    }
    return scoreManifoldGaugeAttempt(
      config as ManifoldGaugeSimulationConfig,
      responses,
      resolveLessonMasteryPolicy(experience).threshold,
    );
  }

  if (type === 'knowledge-check') {
    const questions = Array.isArray(experience.knowledgeChecks) ? experience.knowledgeChecks : [];
    if (!questions.length || responses.length !== questions.length) return null;

    const missed: number[] = [];
    questions.forEach((question: any, index: number) => {
      const correct = Number(question.correct ?? question.correctAnswer);
      if (responses[index] !== correct) missed.push(index);
    });
    const correctCount = questions.length - missed.length;
    const score = Math.round((correctCount / questions.length) * 100);
    const passingScore = resolveLessonMasteryPolicy(experience).threshold;
    const objectiveMap = Array.isArray(experience.remediation?.objectiveMap)
      ? experience.remediation.objectiveMap
      : [];
    const weakObjectives = missed
      .map((index) => String(objectiveMap[index] ?? '').trim())
      .filter(Boolean);

    return {
      score,
      completed: score >= passingScore,
      weakObjectives: [...new Set(weakObjectives)],
      feedback: {
        correctCount,
        questionCount: questions.length,
        passingScore,
        reviewMessage:
          experience.remediation?.reviewMessage ??
          'Review the missed objectives and retry the knowledge check.',
      },
    };
  }

  const activity = type === 'case-study' ? experience.caseStudy : experience.scenario;
  const options = Array.isArray(activity?.options) ? activity.options : [];
  const selected = options[responses[0]];
  if (!selected) return null;
  const completed = selected.isCorrect === true;
  return {
    score: completed ? 100 : 0,
    completed,
    weakObjectives: completed ? [] : [String(activity.title ?? 'Applied decision')],
    feedback: {
      selected: responses[0],
      message:
        selected.feedback ??
        (completed ? 'Correct. Apply that reasoning on the job.' : 'Review the lesson and retry.'),
    },
  };
}

type Interaction = {
  id: string;
  type: string;
  title: string;
  position: string;
  completed: boolean;
  score?: number;
  attempts: number;
  data: Record<string, unknown>;
};

function stateFor(id: string, rows: Array<Record<string, any>>) {
  const row = rows.find((item) => item.interaction_id === id || item.interaction_type === id);
  return {
    completed: !!row?.completed,
    score: row?.score as number | undefined,
    attempts: Number(row?.attempts ?? 0),
  };
}

function experienceToInteractions(
  slug: string,
  experience: Record<string, any>,
  rows: Array<Record<string, any>>,
): Interaction[] {
  const out: Interaction[] = [];
  const add = (suffix: string, type: string, title: string, data: any, position = 'inline') => {
    if (data === undefined || data === null || (Array.isArray(data) && data.length === 0)) return;
    const id = `${slug}-${suffix}`;
    out.push({
      id,
      type,
      title,
      position,
      ...stateFor(id, rows),
      data: typeof data === 'object' ? data : { value: data },
    });
  };
  const manufacturing = parseManufacturingSimulation(experience.manufacturingSimulation);
  if (manufacturing) {
    const saved = rows.find((row) => row.interaction_id === `${slug}-manufacturing`);
    // Only service-recorded simulation rows reach this function. Regrade them
    // against current authoring rather than replaying stale scores or feedback.
    const scored = saved ? evaluateManufacturingSimulation(manufacturing, saved.answers) : null;
    add('manufacturing', 'manufacturing-simulation', manufacturing.title, {
      ...publicManufacturingSimulation(manufacturing),
      initialAttempt: scored
        ? {
            score: scored.score,
            completed: scored.completed,
            attempts: Number(saved?.attempts ?? 0),
            answers: saved?.answers,
            feedback: scored.feedback,
          }
        : null,
    });
    const interaction = out[out.length - 1];
    interaction.completed = scored?.completed === true;
    interaction.score = scored?.score;
    interaction.attempts = Number(saved?.attempts ?? 0);
  }
  // Presentations rotate deterministically by the attempts already recorded
  // for each interaction, so a retake never serves the identical question and
  // option sequence. POST applies the same rotation before scoring.
  if (Array.isArray(experience.knowledgeChecks) && experience.knowledgeChecks.length > 0) {
    add('kc', 'knowledge-check', 'Knowledge Check', {
      questions: rotateKnowledgeChecks(
        experience.knowledgeChecks,
        stateFor(`${slug}-kc`, rows).attempts,
        `${slug}-kc`,
      ),
      passingScore: experience.remediation?.passingScore ?? 80,
      remediation: experience.remediation ?? null,
    });
  }
  if (Array.isArray(experience.reassessment) && experience.reassessment.length)
    add('reassessment', 'knowledge-check', 'Reassessment', {
      questions: rotateKnowledgeChecks(
        experience.reassessment,
        stateFor(`${slug}-reassessment`, rows).attempts,
        `${slug}-reassessment`,
      ),
      passingScore: experience.remediation?.passingScore ?? 80,
      remediation: experience.remediation ?? null,
    });
  add(
    'scenario',
    'scenario',
    experience.scenario?.title ?? 'Workplace Scenario',
    experience.scenario && Array.isArray(experience.scenario.options)
      ? {
          ...experience.scenario,
          options: rotateOptionOrder(
            experience.scenario.options,
            stateFor(`${slug}-scenario`, rows).attempts,
            `${slug}-scenario`,
          ),
        }
      : experience.scenario,
    'checkpoint',
  );
  add('hotspots', 'click-to-reveal', 'Interactive Diagram', experience.hotspots);
  add('drag-drop', 'drag-drop', 'Drag and Drop', experience.dragDrop);
  add('matching', 'matching', 'Matching Activity', experience.matching);
  add(
    'case',
    'case-study',
    experience.caseStudy?.title ?? 'Case Study',
    experience.caseStudy && Array.isArray(experience.caseStudy.options)
      ? {
          ...experience.caseStudy,
          options: rotateOptionOrder(
            experience.caseStudy.options,
            stateFor(`${slug}-case`, rows).attempts,
            `${slug}-case`,
          ),
        }
      : experience.caseStudy,
    'checkpoint',
  );
  add(
    'simulation',
    'simulation',
    experience.simulation?.title ?? 'Simulation',
    experience.simulation,
    'end',
  );
  add('decision-tree', 'decision-tree', 'Decision Practice', experience.decisionTree, 'checkpoint');
  add(
    'practical',
    'practical',
    experience.practicalTask?.title ?? 'Hands-on Practical',
    experience.practicalTask,
    'end',
  );
  add(
    'interactive-video',
    'interactive-video',
    experience.interactiveVideo?.title ?? 'Interactive Video',
    experience.interactiveVideo,
  );
  // In-lesson exercises become guided-practice interactions: one per
  // exercise, carrying its steps, worked example, deliverable, and the
  // student's previously saved entries (from their interaction_progress
  // row) so returning students see their work in place.
  for (const guidedPractice of experienceToGuidedPracticeInteractions(slug, experience, rows)) {
    out.push(guidedPractice as Interaction);
  }
  return out;
}
