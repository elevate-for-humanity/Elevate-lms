/**
 * NO-SHELLS RULE (owner order, Dec 24, 2026 — standing since Nov 26, 2026):
 * "No lesson should be a shell — that should be a rule. All lessons that are
 * shells should be built out." / "Don't ever show a student a shell of a
 * workbook, a shell of a course, anything."
 *
 * This module is the rule's detector. It classifies lessons and courses from
 * the canonical store the learner player renders (`course_lessons`), using
 * the platform's own data — never titles alone.
 *
 * Operational definition (matches the Dec 22/23 shell audits, which were
 * verified lesson-by-lesson against production):
 *
 * A LESSON is a shell when ALL of the following hold:
 *   1. its canonical authored content (`content_json`) is absent or
 *      near-empty (< SHELL_CONTENT_JSON_MAX_CHARS serialized chars — the
 *      observed shell range is 2 chars for `{}` stubs and 267 chars for the
 *      ICBP icbp-3-4 metadata-only stub; the smallest verified-complete
 *      legacy-form lessons carry thousands of chars or a real quiz bank);
 *   2. it carries no assessment (`quiz_questions` empty);
 *   3. it carries no activities (`activities` empty).
 * Legacy-form lessons are NOT shells when they carry a real quiz bank or
 * substantive legacy instruction (the CDL/CNA pattern: content_json empty,
 * quiz_questions populated with 20–30-question banks). A lesson whose legacy
 * `content` column holds only a topic outline / development plan (the Tax
 * Preparation / curriculum-development pattern: no quiz, no activities) IS a
 * shell — an outline is not instruction a student can learn from.
 *
 * A COURSE is a shell, at catalog level, when it is published and either:
 *   - it has zero student-visible lessons (no lesson with
 *     approved && is_published) — including the zero-lesson case and the
 *     authored-but-unpublished case (Culinary/EMT/Youth Culinary, Dec 2026);
 *   - it is a FRAGMENT: published with exactly one lesson total where the
 *     course row itself declares no multi-lesson structure — the EPA 608
 *     "Complete Lesson Build" exhibit (total_lessons = 1, published beside
 *     the full 21-lesson EPA course).
 * Draft courses are censused but are not student-facing; their shells are
 * build-out work items, not exposure.
 */

export const SHELL_CONTENT_JSON_MAX_CHARS = 600;

function serializedLength(value) {
  if (value == null) return 0;
  if (typeof value === 'string') return value.length;
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return 0;
  }
}

function arrayLength(value) {
  return Array.isArray(value) ? value.length : 0;
}

/**
 * Classify one canonical lesson row.
 * @returns {{shell: boolean, reasons: string[]}}
 */
export function classifyLessonShell(lesson) {
  const reasons = [];
  const contentJsonLen = serializedLength(lesson?.content_json);
  const quizCount = arrayLength(lesson?.quiz_questions);
  const activityCount = arrayLength(lesson?.activities);
  if (contentJsonLen >= SHELL_CONTENT_JSON_MAX_CHARS) {
    return { shell: false, reasons: [`content_json ${contentJsonLen} chars ≥ ${SHELL_CONTENT_JSON_MAX_CHARS}`] };
  }
  if (quizCount > 0) {
    return { shell: false, reasons: [`carries ${quizCount} quiz questions (legacy-form complete)`] };
  }
  if (activityCount > 0) {
    return { shell: false, reasons: [`carries ${activityCount} activities`] };
  }
  reasons.push(`content_json ${contentJsonLen} chars < ${SHELL_CONTENT_JSON_MAX_CHARS}`);
  reasons.push('no quiz questions');
  reasons.push('no activities');
  return { shell: true, reasons };
}

/**
 * Classify one course from its row + its canonical lessons.
 * @returns {{shell: boolean, kind: string|null, studentFacing: boolean,
 *   shellLessons: object[], visibleLessons: number, totalLessons: number}}
 * kind: 'zero_visible_lessons' | 'fragment' | 'contains_shell_lessons' | null
 */
export function classifyCourseShell(course, lessons) {
  const rows = Array.isArray(lessons) ? lessons : [];
  const published = course?.status === 'published';
  const visibleLessons = rows.filter((l) => l?.approved && l?.is_published).length;
  const shellLessons = rows
    .map((lesson) => ({ lesson, verdict: classifyLessonShell(lesson) }))
    .filter((entry) => entry.verdict.shell)
    .map((entry) => ({
      id: entry.lesson.id,
      slug: entry.lesson.slug,
      title: entry.lesson.title,
      reasons: entry.verdict.reasons,
    }));

  if (published && visibleLessons === 0) {
    return {
      shell: true,
      kind: 'zero_visible_lessons',
      studentFacing: true,
      shellLessons,
      visibleLessons,
      totalLessons: rows.length,
    };
  }
  if (published && rows.length === 1) {
    return {
      shell: true,
      kind: 'fragment',
      studentFacing: true,
      shellLessons,
      visibleLessons,
      totalLessons: rows.length,
    };
  }
  if (shellLessons.length > 0) {
    return {
      shell: true,
      kind: 'contains_shell_lessons',
      studentFacing: published && shellLessons.some((s) => {
        const row = rows.find((l) => l.id === s.id);
        return row?.approved && row?.is_published;
      }),
      shellLessons,
      visibleLessons,
      totalLessons: rows.length,
    };
  }
  return {
    shell: false,
    kind: null,
    studentFacing: false,
    shellLessons: [],
    visibleLessons,
    totalLessons: rows.length,
  };
}

/**
 * Deterministic repair fingerprints. One repair per shell COURSE (the
 * build-out unit is the course build) plus one per STUDENT-FACING shell
 * lesson inside an otherwise-live course (the ICBP icbp-3-4 pattern, where
 * the course build must not re-author the working lessons).
 */
export function shellRepairFingerprint(verdict, course, lesson = null) {
  if (lesson) return `lesson-shell:${lesson.id}`;
  return `course-shell:${course.id}:${verdict.kind}`;
}

export function shellRepairGoal(verdict, course, lesson = null) {
  if (lesson) {
    return (
      `Build out the shell lesson "${lesson.title}" (${lesson.slug}, id ${lesson.id}) in the published course ` +
      `"${course.title}" (${course.id}) to the premium course standard: full authored instruction, activities, ` +
      `and assessment in the canonical lesson store, through the Course Builder machinery — without re-authoring ` +
      `the course's completed lessons. Evidence: ${lesson.reasons.join('; ')}. ` +
      `NO-SHELLS RULE (owner, Dec 24 2026): no lesson may remain a shell.`
    );
  }
  return (
    `Build out the shell course "${course.title}" (${course.id}) — detector kind ${verdict.kind}: ` +
    `${verdict.totalLessons} canonical lessons, ${verdict.visibleLessons} student-visible, ` +
    `${verdict.shellLessons.length} shell lessons — to the premium course standard through the Course Builder ` +
    `machinery (ELLIE's queue): every lesson fully authored (instruction, activities, assessment, no-skip), ` +
    `for students AND instructors, and carried through the publish gate so the lessons are student-visible. ` +
    `NO-SHELLS RULE (owner, Dec 24 2026): a published course must never present as a shell.`
  );
}
