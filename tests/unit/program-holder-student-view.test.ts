import { describe, expect, it } from 'vitest';
import {
  buildEnrollmentLessonDetail,
  type CourseStructure,
  type LessonProgressRecord,
} from '@/lib/program-holder/lesson-detail';
import {
  buildStudentCourseView,
  findNextStep,
  isEnrollmentOnRoster,
} from '@/lib/program-holder/student-view';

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

function detailFor(rows: LessonProgressRecord[]) {
  return buildEnrollmentLessonDetail({
    enrollment: { id: 'enroll-1', user_id: 'auth-1' },
    courses: [course],
    progressRows: rows,
    weekWindow: null,
  });
}

describe('isEnrollmentOnRoster — replica scoping predicate', () => {
  const roster = [{ id: 'enroll-1' }, { id: 'enroll-2' }];

  it('accepts only enrollments on the holder roster', () => {
    expect(isEnrollmentOnRoster(roster, 'enroll-1')).toBe(true);
    expect(isEnrollmentOnRoster(roster, 'enroll-2')).toBe(true);
    expect(isEnrollmentOnRoster(roster, 'enroll-99')).toBe(false);
    expect(isEnrollmentOnRoster([], 'enroll-1')).toBe(false);
    expect(isEnrollmentOnRoster(roster, '')).toBe(false);
  });
});

describe('findNextStep — the next incomplete lesson in order', () => {
  it('is the first lesson when nothing is started', () => {
    expect(findNextStep(detailFor([]))).toMatchObject({
      lessonId: 'lesson-1',
      lessonTitle: 'Intro',
      moduleTitle: 'Foundations',
      courseTitle: 'Bookkeeping',
    });
  });

  it('skips completed lessons across module boundaries', () => {
    const detail = detailFor([
      { user_id: 'auth-1', lesson_id: 'lesson-1', completed: true },
      { user_id: 'auth-1', lesson_id: 'lesson-2', completed: true },
    ]);
    expect(findNextStep(detail)).toMatchObject({ lessonId: 'lesson-3', moduleTitle: 'Payroll' });
  });

  it('points at an opened lesson the student is mid-way through', () => {
    const detail = detailFor([
      { user_id: 'auth-1', lesson_id: 'lesson-1', completed: true },
      { user_id: 'auth-1', lesson_id: 'lesson-2', completed: false, last_watched: '2026-01-06T00:00:00Z' },
    ]);
    expect(findNextStep(detail)?.lessonId).toBe('lesson-2');
  });

  it('is null when every lesson is completed', () => {
    const detail = detailFor([
      { user_id: 'auth-1', lesson_id: 'lesson-1', completed: true },
      { user_id: 'auth-1', lesson_id: 'lesson-2', completed: true },
      { user_id: 'auth-1', lesson_id: 'lesson-3', completed: true },
    ]);
    expect(findNextStep(detail)).toBeNull();
  });
});

describe('buildStudentCourseView — dashboard-matching replica data', () => {
  it('carries the lesson-detail progress percent and counts unchanged', () => {
    const detail = detailFor([
      { user_id: 'auth-1', lesson_id: 'lesson-1', completed: true },
      { user_id: 'auth-1', lesson_id: 'lesson-2', completed: false, last_watched: '2026-01-06T00:00:00Z' },
    ]);
    const view = buildStudentCourseView(detail);
    expect(view.progressPercent).toBe(detail.progressPercent);
    expect(view.progressPercent).toBe(33);
    expect(view.totalLessons).toBe(3);
    expect(view.completedLessons).toBe(1);
    expect(view.openedLessons).toBe(1);
    expect(view.untouchedLessons).toBe(1);
    expect(view.allComplete).toBe(false);
    expect(view.courses).toBe(detail.courses);
  });

  it('flags allComplete only when every lesson is done', () => {
    const detail = detailFor([
      { user_id: 'auth-1', lesson_id: 'lesson-1', completed: true },
      { user_id: 'auth-1', lesson_id: 'lesson-2', completed: true },
      { user_id: 'auth-1', lesson_id: 'lesson-3', completed: true },
    ]);
    const view = buildStudentCourseView(detail);
    expect(view.allComplete).toBe(true);
    expect(view.progressPercent).toBe(100);
    expect(view.nextStep).toBeNull();
  });
});
