/**
 * Student-view replica derivation for the holder portal (Phase 5).
 *
 * Pure helpers — no I/O. The replica page feeds them the Phase 2
 * studentLessonDetails entry for one enrollment; everything rendered is
 * the student's own course structure and states, with percentages from
 * lesson-detail.ts (calcProgressPercent — identical to the learner
 * dashboard). This is a holder-side replica, NOT impersonation: no
 * session swap, no handoff, no learner-surface links.
 */

import type { HolderCourseProgress, HolderEnrollmentLessonDetail } from './lesson-detail';

export type StudentNextStep = {
  courseId: string;
  courseTitle: string;
  moduleTitle: string;
  lessonId: string;
  lessonTitle: string;
};

export type StudentCourseView = {
  courses: HolderCourseProgress[];
  totalLessons: number;
  completedLessons: number;
  openedLessons: number;
  untouchedLessons: number;
  /** Same percent the student's dashboard shows (calcProgressPercent). */
  progressPercent: number;
  /** First not-yet-completed lesson in course order; null when finished. */
  nextStep: StudentNextStep | null;
  allComplete: boolean;
};

/**
 * Roster scoping predicate for the replica: the enrollment must be one
 * of the holder's own roster rows (the workspace loader already scopes
 * `enrollments` to the holder's roster, including regional team scope).
 * Anything else must 404 — never render another holder's student.
 */
export function isEnrollmentOnRoster(
  rosterEnrollments: readonly { id?: string | null }[],
  enrollmentId: string,
): boolean {
  if (!enrollmentId) return false;
  return rosterEnrollments.some((row) => row?.id === enrollmentId);
}

/** The student's next step: the first lesson not yet completed, in order. */
export function findNextStep(detail: HolderEnrollmentLessonDetail): StudentNextStep | null {
  for (const course of detail.courses) {
    for (const module of course.modules) {
      for (const lesson of module.lessons) {
        if (lesson.state !== 'completed') {
          return {
            courseId: course.courseId,
            courseTitle: course.title,
            moduleTitle: module.title,
            lessonId: lesson.lessonId,
            lessonTitle: lesson.title,
          };
        }
      }
    }
  }
  return null;
}

export function buildStudentCourseView(detail: HolderEnrollmentLessonDetail): StudentCourseView {
  return {
    courses: detail.courses,
    totalLessons: detail.totalLessons,
    completedLessons: detail.completedLessons,
    openedLessons: detail.openedLessons,
    untouchedLessons: detail.untouchedLessons,
    progressPercent: detail.progressPercent,
    nextStep: findNextStep(detail),
    allComplete: detail.totalLessons > 0 && detail.completedLessons >= detail.totalLessons,
  };
}

/** Look up only the published lesson already in the holder-authorized course outline. */
export function findRosterLesson(view: StudentCourseView, lessonId: string) {
  for (const course of view.courses) {
    for (const module of course.modules) {
      const lesson = module.lessons.find(item => item.lessonId === lessonId);
      if (lesson) return { courseId: course.courseId, courseTitle: course.title, lesson };
    }
  }
  return null;
}
