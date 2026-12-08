/**
 * Course completeness evaluation — ONE shared definition of "complete"
 * for an LMS course (Dec 7, 2026, owner addendum C1 + tightening).
 *
 * A course counts complete only when ALL of these hold:
 *  - it has at least one lesson, and EVERY lesson is published;
 *  - every lesson has a nonzero duration;
 *  - it carries at least one assignment (assignments have no visibility
 *    flag in the schema — every assignment row on an enrolled course is
 *    student-visible, so carried == visible, reported as both numbers);
 *  - every assessment-type lesson has at least one saved question
 *    (reported per assessment, so a zero-question assessment is a named
 *    gap, never a silent shell);
 *  - no lesson's objectives are bare codes (e.g. "3.4.1–3.4.4" with no
 *    written objective).
 *
 * Assessment lessons without a configured passing_score are WARNINGS
 * (the platform default applies), not gaps — thresholds are never
 * invented here.
 */

export type CompletenessLesson = {
  id: string;
  title: string;
  is_published: boolean | null;
  duration_minutes: number | null;
  lesson_type: string | null;
  quiz_questions: unknown;
  learning_objectives: unknown;
  passing_score: number | null;
};

export type AssessmentCompleteness = {
  lessonId: string;
  title: string;
  questionCount: number;
  passingScoreConfigured: boolean;
};

export type CourseCompleteness = {
  complete: boolean;
  gaps: string[];
  warnings: string[];
  lessonsTotal: number;
  lessonsPublished: number;
  lessonsWithDuration: number;
  assignmentsTotal: number;
  assignmentsVisible: number;
  assessments: AssessmentCompleteness[];
};

const ASSESSMENT_TYPES = new Set(['checkpoint', 'quiz', 'exam']);

export function isAssessmentLesson(lesson: CompletenessLesson): boolean {
  if (lesson.lesson_type && ASSESSMENT_TYPES.has(lesson.lesson_type)) return true;
  return Array.isArray(lesson.quiz_questions) && lesson.quiz_questions.length > 0;
}

export function questionCount(lesson: CompletenessLesson): number {
  return Array.isArray(lesson.quiz_questions) ? lesson.quiz_questions.length : 0;
}

/** True when an objective entry is only a code/number range, no words. */
export function isBareCodeObjective(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  if (!text) return false;
  // Letters would make it a written objective; digits/punctuation only = code.
  return !/[A-Za-z]{2,}/.test(text) && /\d/.test(text);
}

export function lessonHasBareCodeObjectives(lesson: CompletenessLesson): boolean {
  if (!Array.isArray(lesson.learning_objectives)) return false;
  return lesson.learning_objectives.some(isBareCodeObjective);
}

export function evaluateCourseCompleteness(input: {
  lessons: CompletenessLesson[];
  assignments: Array<{ id: string }>;
}): CourseCompleteness {
  const { lessons, assignments } = input;
  const gaps: string[] = [];
  const warnings: string[] = [];

  const lessonsTotal = lessons.length;
  const lessonsPublished = lessons.filter((l) => l.is_published === true).length;
  const lessonsWithDuration = lessons.filter((l) => (l.duration_minutes ?? 0) > 0).length;

  if (lessonsTotal === 0) gaps.push('No lessons');
  if (lessonsPublished < lessonsTotal) {
    gaps.push(`${lessonsTotal - lessonsPublished} of ${lessonsTotal} lessons unpublished`);
  }
  if (lessonsWithDuration < lessonsTotal) {
    gaps.push(`${lessonsTotal - lessonsWithDuration} lessons with zero duration`);
  }

  const assessments: AssessmentCompleteness[] = lessons.filter(isAssessmentLesson).map((lesson) => ({
    lessonId: lesson.id,
    title: lesson.title,
    questionCount: questionCount(lesson),
    passingScoreConfigured: lesson.passing_score != null,
  }));
  for (const assessment of assessments) {
    if (assessment.questionCount === 0) {
      gaps.push(`Assessment "${assessment.title}" has no saved questions`);
    }
    if (!assessment.passingScoreConfigured) {
      warnings.push(
        `Assessment "${assessment.title}" has no configured passing score (platform default applies)`,
      );
    }
  }

  const bareCodeLessons = lessons.filter(lessonHasBareCodeObjectives);
  for (const lesson of bareCodeLessons) {
    gaps.push(`Lesson "${lesson.title}" objectives are bare codes`);
  }

  if (assignments.length === 0) {
    gaps.push('No assignments');
  }

  return {
    complete: gaps.length === 0,
    gaps,
    warnings,
    lessonsTotal,
    lessonsPublished,
    lessonsWithDuration,
    assignmentsTotal: assignments.length,
    assignmentsVisible: assignments.length,
    assessments,
  };
}
