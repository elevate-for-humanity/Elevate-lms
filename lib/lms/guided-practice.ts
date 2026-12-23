import { z } from 'zod';

/**
 * Guided practice — the in-lesson workspace for `experience.exercises`
 * ("Learn by Doing" cards). Phase 1 rendered the worked example and the
 * instruction steps but gave the student nowhere to write or save work
 * in-lesson. Phase 2 stores that work as a first-class interaction in
 * `interaction_progress` with interaction_type 'guided-practice'
 * (migration 20261220220000_guided_practice_interaction_type.sql).
 *
 * Scoring is COMPLETION-ONLY (Phase 1 spec): guided practice is complete
 * when the student has submitted real work in every step entry — and in
 * the deliverable entry when the exercise names a deliverable. It is
 * never auto-graded for correctness. An empty or partial submission
 * saves the student's draft but does not complete the interaction.
 */

export const GUIDED_PRACTICE_INTERACTION_TYPE = 'guided-practice' as const;

export type GuidedPracticeExercise = {
  id?: unknown;
  title?: unknown;
  instructions?: unknown;
  workedExample?: unknown;
  expectedArtifact?: unknown;
  deliverable?: unknown;
};

export type GuidedPracticeInteractionData = {
  title: string;
  exerciseIndex: number;
  exerciseId: string | null;
  steps: string[];
  workedExample: string | null;
  expectedArtifact: string | null;
  savedAnswers: string[];
};

export type GuidedPracticeInteraction = {
  id: string;
  type: typeof GUIDED_PRACTICE_INTERACTION_TYPE;
  title: string;
  position: string;
  completed: boolean;
  score?: number;
  attempts: number;
  data: GuidedPracticeInteractionData;
};

function asString(value: unknown): string {
  return typeof value === 'string' ? value : value == null ? '' : String(value);
}

export function guidedPracticeSteps(exercise: GuidedPracticeExercise): string[] {
  return Array.isArray(exercise?.instructions)
    ? exercise.instructions.map((step) => asString(step)).filter((step) => step.trim().length > 0)
    : [];
}

/**
 * Answer-key guard. Some authored lessons stored the full worked solution in
 * `expectedArtifact` (values such as "Correct: ..." or "Correct response:
 * ..."). The workspace renders `expectedArtifact` verbatim as the
 * pre-submission "Deliverable:" label, so a key stored there hands the
 * student the answers before they write anything. A deliverable label must
 * describe the work product, never state the correct result, so key-shaped
 * text is never treated as a deliverable: the exercise keeps its step
 * entries and no deliverable entry is created from a key. The server-side
 * scorer uses this same function, so the entry layout stays identical on
 * both sides and saved work keeps aligning by index (steps first).
 * The Course Builder contract keeps the key itself in the exercise's
 * server-side `answerKey` field (see lesson-contract-normalizer), which this
 * payload builder never reads.
 */
const ANSWER_KEY_PATTERNS: RegExp[] = [
  /^\s*correct\b/i,
  /^\s*the correct\b/i,
  /^\s*answer\s*:/i,
  /\bcorrect (answer|classification|response) is\b/i,
];

export function isAnswerKeyText(value: string): boolean {
  return ANSWER_KEY_PATTERNS.some((pattern) => pattern.test(value));
}

export function guidedPracticeDeliverable(exercise: GuidedPracticeExercise): string | null {
  const value = asString(exercise?.expectedArtifact ?? exercise?.deliverable).trim();
  if (!value) return null;
  if (isAnswerKeyText(value)) return null;
  return value;
}

/**
 * Entry layout for a saved attempt: one text entry per instruction step,
 * followed by one deliverable entry when the exercise names a deliverable.
 * With no steps and no deliverable there is a single free-work entry so an
 * exercise always has somewhere to write.
 */
export function guidedPracticeEntryCount(exercise: GuidedPracticeExercise): number {
  const steps = guidedPracticeSteps(exercise).length;
  const deliverable = guidedPracticeDeliverable(exercise) ? 1 : 0;
  return Math.max(1, steps + deliverable);
}

export function guidedPracticeInteractionId(
  lessonSlug: string,
  exercise: GuidedPracticeExercise,
  index: number,
): string {
  const authoredId = asString(exercise?.id).trim();
  return authoredId ? `${lessonSlug}-exercise-${authoredId}` : `${lessonSlug}-exercise-${index}`;
}

export function exerciseToGuidedPracticeInteraction(
  lessonSlug: string,
  exercise: GuidedPracticeExercise,
  index: number,
  row?: Record<string, any> | null,
): GuidedPracticeInteraction {
  const id = guidedPracticeInteractionId(lessonSlug, exercise, index);
  const savedAnswers = Array.isArray(row?.answers)
    ? row.answers.map((entry: unknown) => asString(entry))
    : [];
  return {
    id,
    type: GUIDED_PRACTICE_INTERACTION_TYPE,
    title: asString(exercise?.title).trim() || `Exercise ${index + 1}`,
    position: 'inline',
    completed: row?.completed === true,
    score: typeof row?.score === 'number' ? row.score : undefined,
    attempts: Number(row?.attempts ?? 0),
    data: {
      title: asString(exercise?.title).trim() || `Exercise ${index + 1}`,
      exerciseIndex: index,
      exerciseId: asString(exercise?.id).trim() || null,
      steps: guidedPracticeSteps(exercise),
      workedExample: asString(exercise?.workedExample).trim() || null,
      expectedArtifact: guidedPracticeDeliverable(exercise),
      savedAnswers,
    },
  };
}

/** Map every authored exercise in a lesson experience to a guided-practice interaction. */
export function experienceToGuidedPracticeInteractions(
  lessonSlug: string,
  experience: Record<string, any>,
  rows: Array<Record<string, any>>,
): GuidedPracticeInteraction[] {
  const exercises = Array.isArray(experience?.exercises) ? experience.exercises : [];
  return exercises
    .filter((exercise: unknown) => exercise && typeof exercise === 'object')
    .map((exercise: GuidedPracticeExercise, index: number) => {
      const id = guidedPracticeInteractionId(lessonSlug, exercise, index);
      const row = rows.find((item) => item.interaction_id === id) ?? null;
      return exerciseToGuidedPracticeInteraction(lessonSlug, exercise, index, row);
    });
}

/** Zod schema for a guided-practice attempt posted to /api/learner/interactions. */
export const GuidedPracticeAttemptSchema = z.object({
  courseId: z.string().uuid(),
  lessonId: z.string().uuid(),
  interactionId: z.string().min(1).max(240),
  interactionType: z.literal(GUIDED_PRACTICE_INTERACTION_TYPE),
  // One free-text entry per step, plus the deliverable entry when present.
  responses: z.array(z.string().max(10000)).min(1).max(60),
});

export type GuidedPracticeAttempt = z.infer<typeof GuidedPracticeAttemptSchema>;

/**
 * Completion-only scorer. `completed` is true only when every expected
 * entry carries non-whitespace work; `score` is the percentage of
 * expected entries filled (100 only when complete). No correctness
 * judgement is made about the content of the work.
 */
export function scoreGuidedPracticeAttempt(
  responses: string[],
  exercise: GuidedPracticeExercise,
): {
  score: number;
  completed: boolean;
  weakObjectives: string[];
  feedback: Record<string, unknown>;
} {
  const expected = guidedPracticeEntryCount(exercise);
  const filled = Array.from({ length: expected }, (_, index) =>
    typeof responses[index] === 'string' ? responses[index].trim().length > 0 : false,
  );
  const filledCount = filled.filter(Boolean).length;
  const completed = filledCount === expected;
  return {
    score: Math.round((filledCount / expected) * 100),
    completed,
    weakObjectives: [],
    feedback: {
      completionOnly: true,
      filledEntries: filledCount,
      expectedEntries: expected,
      message: completed
        ? 'Guided practice submitted. Your work is saved with this lesson.'
        : 'Add your work to every step (and the deliverable) to complete this guided practice. Your draft is saved.',
    },
  };
}
