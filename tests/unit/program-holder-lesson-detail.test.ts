import { describe, expect, it } from 'vitest';
import {
  buildEnrollmentLessonDetail,
  candidateLearnerIds,
  countCompletedInWindow,
  indexLessonProgress,
  lessonStateOf,
  type CourseStructure,
  type LessonProgressRecord,
} from '@/lib/program-holder/lesson-detail';

const course: CourseStructure = {
  courseId: 'course-1',
  title: 'Bookkeeping',
  modules: [
    {
      moduleId: 'mod-1',
      title: 'Foundations',
      lessons: [
        { lessonId: 'lesson-1', title: 'Intro' },
        { lessonId: 'lesson-2', title: 'Chart of Accounts' },
      ],
    },
    {
      moduleId: 'mod-2',
      title: 'Payroll',
      lessons: [{ lessonId: 'lesson-3', title: 'Payroll Basics' }],
    },
  ],
};

describe('candidateLearnerIds — pinned keying with defensive fallback', () => {
  it('puts enrollment.user_id (the auth id the learner app writes) first', () => {
    expect(candidateLearnerIds({ user_id: 'auth-1', student_id: 'auth-1' })).toEqual(['auth-1']);
    expect(candidateLearnerIds({ user_id: 'auth-1', student_id: null })).toEqual(['auth-1']);
  });

  it('keeps a differing student_id as the fallback id', () => {
    expect(candidateLearnerIds({ user_id: 'auth-1', student_id: 'legacy-2' })).toEqual([
      'auth-1',
      'legacy-2',
    ]);
    expect(candidateLearnerIds({ user_id: null, student_id: 'legacy-2' })).toEqual(['legacy-2']);
    expect(candidateLearnerIds({ user_id: null, student_id: null })).toEqual([]);
    expect(candidateLearnerIds({ user_id: '  ', student_id: '' })).toEqual([]);
  });
});

describe('lessonStateOf', () => {
  it('derives completed / opened / untouched from the canonical row', () => {
    expect(lessonStateOf(null)).toBe('untouched');
    expect(lessonStateOf(undefined)).toBe('untouched');
    expect(lessonStateOf({ completed: true })).toBe('completed');
    expect(lessonStateOf({ completed: false, last_watched: '2026-01-06T00:00:00Z' })).toBe('opened');
    // A row only exists because the learner opened the lesson.
    expect(lessonStateOf({ completed: false })).toBe('opened');
  });
});

describe('indexLessonProgress — dual-id fallback and dedupe', () => {
  const enrollment = { user_id: 'auth-1', student_id: 'legacy-2' };

  it('reads rows written under the fallback student_id', () => {
    const rows: LessonProgressRecord[] = [
      { user_id: 'legacy-2', lesson_id: 'lesson-1', completed: true, completed_at: '2026-01-06T00:00:00Z' },
    ];
    const index = indexLessonProgress(enrollment, rows);
    expect(lessonStateOf(index.get('lesson-1'))).toBe('completed');
  });

  it('ignores rows belonging to other learners', () => {
    const rows: LessonProgressRecord[] = [
      { user_id: 'someone-else', lesson_id: 'lesson-1', completed: true },
    ];
    expect(indexLessonProgress(enrollment, rows).size).toBe(0);
  });

  it('dedupes by lesson_id with the completed row winning across ids', () => {
    const rows: LessonProgressRecord[] = [
      { user_id: 'auth-1', lesson_id: 'lesson-1', completed: false, last_watched: '2026-01-07T00:00:00Z', updated_at: '2026-01-07T00:00:00Z' },
      { user_id: 'legacy-2', lesson_id: 'lesson-1', completed: true, completed_at: '2026-01-06T00:00:00Z', updated_at: '2026-01-06T00:00:00Z' },
    ];
    const index = indexLessonProgress(enrollment, rows);
    expect(index.size).toBe(1);
    expect(lessonStateOf(index.get('lesson-1'))).toBe('completed');
  });

  it('keeps the most recently touched row when neither duplicate is completed', () => {
    const rows: LessonProgressRecord[] = [
      { user_id: 'legacy-2', lesson_id: 'lesson-1', completed: false, updated_at: '2026-01-05T00:00:00Z' },
      { user_id: 'auth-1', lesson_id: 'lesson-1', completed: false, updated_at: '2026-01-08T00:00:00Z' },
    ];
    const index = indexLessonProgress(enrollment, rows);
    expect(index.get('lesson-1')?.user_id).toBe('auth-1');
  });
});

describe('buildEnrollmentLessonDetail', () => {
  const enrollment = { id: 'enr-1', user_id: 'auth-1', student_id: 'auth-1' };
  const weekWindow = { start: '2026-01-12', end: '2026-01-19' };

  it('groups lesson states by module and matches dashboard percent semantics', () => {
    const detail = buildEnrollmentLessonDetail({
      enrollment,
      courses: [course],
      progressRows: [
        { user_id: 'auth-1', lesson_id: 'lesson-1', completed: true, completed_at: '2026-01-13T09:00:00Z' },
        { user_id: 'auth-1', lesson_id: 'lesson-2', completed: false, last_watched: '2026-01-13T10:00:00Z' },
      ],
      weekWindow,
    });
    expect(detail.totalLessons).toBe(3);
    expect(detail.completedLessons).toBe(1);
    expect(detail.openedLessons).toBe(1);
    expect(detail.untouchedLessons).toBe(1);
    // calcProgressPercent(1, 3) — the learner dashboard's own rounding.
    expect(detail.progressPercent).toBe(33);
    expect(detail.courses[0].modules[0].lessons.map((lesson) => lesson.state)).toEqual([
      'completed',
      'opened',
    ]);
    expect(detail.courses[0].modules[1].lessons[0].state).toBe('untouched');
    expect(detail.completedThisWeek).toBe(1);
  });

  it('counts completions only inside the current week window', () => {
    const detail = buildEnrollmentLessonDetail({
      enrollment,
      courses: [course],
      progressRows: [
        { user_id: 'auth-1', lesson_id: 'lesson-1', completed: true, completed_at: '2026-01-05T09:00:00Z' },
        { user_id: 'auth-1', lesson_id: 'lesson-2', completed: true, completed_at: '2026-01-19T00:00:00Z' },
        { user_id: 'auth-1', lesson_id: 'lesson-3', completed: true, completed_at: null },
      ],
      weekWindow,
    });
    // lesson-1 finished last week; lesson-2 lands on the exclusive window
    // end (next week); lesson-3 has no completion timestamp to place.
    expect(detail.completedThisWeek).toBe(0);
    expect(detail.completedLessons).toBe(3);
  });

  it('returns 0 completed-this-week without a week window (before start)', () => {
    const detail = buildEnrollmentLessonDetail({
      enrollment,
      courses: [course],
      progressRows: [
        { user_id: 'auth-1', lesson_id: 'lesson-1', completed: true, completed_at: '2026-01-13T09:00:00Z' },
      ],
      weekWindow: null,
    });
    expect(detail.completedThisWeek).toBe(0);
    expect(countCompletedInWindow(new Map(), null)).toBe(0);
  });

  it('aggregates across every course on the enrollment', () => {
    const examPrep: CourseStructure = {
      courseId: 'course-2',
      title: 'Exam Prep',
      modules: [
        { moduleId: null, title: 'Course lessons', lessons: [{ lessonId: 'exam-1', title: 'Practice Exam' }] },
      ],
    };
    const detail = buildEnrollmentLessonDetail({
      enrollment,
      courses: [course, examPrep],
      progressRows: [
        { user_id: 'auth-1', lesson_id: 'exam-1', completed: true, completed_at: '2026-01-12T08:00:00Z' },
      ],
      weekWindow,
    });
    expect(detail.totalLessons).toBe(4);
    expect(detail.completedLessons).toBe(1);
    expect(detail.progressPercent).toBe(25);
    expect(detail.courses).toHaveLength(2);
    expect(detail.completedThisWeek).toBe(1);
  });

  it('handles an enrollment with no courses', () => {
    const detail = buildEnrollmentLessonDetail({
      enrollment,
      courses: [],
      progressRows: [],
      weekWindow,
    });
    expect(detail.totalLessons).toBe(0);
    expect(detail.progressPercent).toBe(0);
    expect(detail.courses).toEqual([]);
  });
});
