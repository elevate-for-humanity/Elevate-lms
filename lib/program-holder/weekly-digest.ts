/**
 * End-of-week incomplete digest for program holders (Phase 4).
 *
 * Pure module — no I/O, no Date.now(). The cron route passes `today`
 * (YYYY-MM-DD) and the Phase 2/3 derivations (lesson-detail detail +
 * pace computation per enrollment); this module decides what was due in
 * the most recently COMPLETED pace week and what was not finished.
 *
 * WEEK SEMANTICS: pace weeks are anchored on each enrollment's start
 * date (see pace.ts), not on the calendar. A week is only reported once
 * it has fully ended, so the evaluated week is:
 *   - pace.currentWeek - 1 while the schedule is in progress (the week
 *     containing `today` is still open and is never reported early);
 *   - pace.scheduleWeeks once the schedule has run out (the final week,
 *     so a student who is past schedule with lessons unfinished keeps
 *     appearing while their enrollment stays active);
 *   - 0 (nothing to report) before the first week ends, before the
 *     start date, or when there is no start date / no lessons.
 * The scheduler invokes the cron weekly (Monday 09:00 UTC slot in
 * .github/workflows/cron-scheduler.yml), so each pace week is evaluated
 * exactly once as it completes.
 *
 * DUE SET: pace is count-based (the first N lessons in course order are
 * due by the end of week N), so a week's due lessons are the ordered
 * slice [dueCumulative(week-1), dueCumulative(week)) of the flattened
 * course structure — the same order the student sees.
 *
 * Students with nothing incomplete in the evaluated week are OMITTED
 * from the digest (the holder preference surface —
 * ProgramHolderNotificationPreferences / email_course_updates — has no
 * "include caught-up students" setting, so omission is the only
 * preference-consistent choice; see the cron run module).
 */

import type { HolderEnrollmentLessonDetail, LessonState } from './lesson-detail';
import type { PaceComputation } from './pace';

export type DigestLessonRef = {
  lessonId: string;
  title: string;
  courseTitle: string;
  moduleTitle: string;
  state: LessonState;
};

export type StudentWeekDigest = {
  enrollmentId: string;
  studentName: string;
  /** 1-based pace week that was evaluated (the week that just ended). */
  week: number;
  weekStartsOn: string | null;
  /** Exclusive end of the evaluated week (YYYY-MM-DD). */
  weekEndsOn: string | null;
  dueCount: number;
  completedCount: number;
  incompleteCount: number;
  incompleteLessons: DigestLessonRef[];
};

export type HolderWeeklyDigest = {
  holderId: string;
  holderName: string;
  students: StudentWeekDigest[];
  totalDue: number;
  totalCompleted: number;
  totalIncomplete: number;
  hasIncomplete: boolean;
};

export type DigestStudentInput = {
  enrollmentId: string;
  studentName: string;
  detail: HolderEnrollmentLessonDetail;
  pace: PaceComputation;
};

/** Lessons in the exact order the student encounters them. */
export function flattenDetailLessons(detail: HolderEnrollmentLessonDetail): DigestLessonRef[] {
  const flat: DigestLessonRef[] = [];
  for (const course of detail.courses) {
    for (const module of course.modules) {
      for (const lesson of module.lessons) {
        flat.push({
          lessonId: lesson.lessonId,
          title: lesson.title,
          courseTitle: course.title,
          moduleTitle: module.title,
          state: lesson.state,
        });
      }
    }
  }
  return flat;
}

/** The most recently completed pace week for this enrollment (0 = none yet). */
export function evaluatedWeekNumber(pace: PaceComputation): number {
  if (pace.totalLessons <= 0 || pace.scheduleWeeks <= 0 || !pace.startDate) return 0;
  if (pace.status === 'past_schedule') return pace.scheduleWeeks;
  if (pace.status !== 'in_progress') return 0;
  return Math.max(0, pace.currentWeek - 1);
}

/**
 * One student's evaluated-week result, or null when there is nothing to
 * evaluate (no completed week yet, or nothing came due that week).
 * A student who finished everything due is returned with
 * incompleteCount 0 — aggregation decides whether they are listed.
 */
export function buildStudentWeekDigest(input: DigestStudentInput): StudentWeekDigest | null {
  const week = evaluatedWeekNumber(input.pace);
  if (week <= 0) return null;
  const scheduleWeek = input.pace.schedule[week - 1];
  if (!scheduleWeek || scheduleWeek.dueThisWeek <= 0) return null;

  const flat = flattenDetailLessons(input.detail);
  const dueLessons = flat.slice(
    scheduleWeek.dueCumulative - scheduleWeek.dueThisWeek,
    scheduleWeek.dueCumulative,
  );
  const incompleteLessons = dueLessons.filter((lesson) => lesson.state !== 'completed');
  return {
    enrollmentId: input.enrollmentId,
    studentName: input.studentName,
    week,
    weekStartsOn: scheduleWeek.startsOn,
    weekEndsOn: scheduleWeek.endsOn,
    dueCount: dueLessons.length,
    completedCount: dueLessons.length - incompleteLessons.length,
    incompleteCount: incompleteLessons.length,
    incompleteLessons,
  };
}

/**
 * One digest per holder: only students with incomplete due lessons are
 * listed. `hasIncomplete` false means the cron must not send anything.
 */
export function buildHolderWeeklyDigest(input: {
  holderId: string;
  holderName: string;
  students: readonly DigestStudentInput[];
}): HolderWeeklyDigest {
  const students: StudentWeekDigest[] = [];
  for (const student of input.students) {
    const entry = buildStudentWeekDigest(student);
    if (entry && entry.incompleteCount > 0) students.push(entry);
  }
  return {
    holderId: input.holderId,
    holderName: input.holderName,
    students,
    totalDue: students.reduce((sum, entry) => sum + entry.dueCount, 0),
    totalCompleted: students.reduce((sum, entry) => sum + entry.completedCount, 0),
    totalIncomplete: students.reduce((sum, entry) => sum + entry.incompleteCount, 0),
    hasIncomplete: students.length > 0,
  };
}

export function digestSubject(digest: HolderWeeklyDigest): string {
  const studentWord = digest.students.length === 1 ? 'student' : 'students';
  const lessonWord = digest.totalIncomplete === 1 ? 'lesson' : 'lessons';
  return `Weekly progress: ${digest.totalIncomplete} ${lessonWord} not completed across ${digest.students.length} ${studentWord}`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function renderWeeklyDigestText(digest: HolderWeeklyDigest): string {
  const lines: string[] = [
    `Hi ${digest.holderName},`,
    '',
    'Here is the end-of-week progress for your students: what was due in the week that just ended, and what was not completed.',
    '',
  ];
  for (const student of digest.students) {
    lines.push(
      `${student.studentName} — Week ${student.week}: ${student.completedCount} of ${student.dueCount} due lessons completed; ${student.incompleteCount} not completed:`,
    );
    for (const lesson of student.incompleteLessons) {
      lines.push(`  - ${lesson.title} (${lesson.courseTitle} · ${lesson.moduleTitle})`);
    }
    lines.push('');
  }
  lines.push('Open your Program Holder portal to see each student\u2019s lessons and pace.');
  return lines.join('\n');
}

export function renderWeeklyDigestHtml(digest: HolderWeeklyDigest): string {
  const sections = digest.students
    .map((student) => {
      const items = student.incompleteLessons
        .map(
          (lesson) =>
            `<li>${escapeHtml(lesson.title)} <span style="color:#666;">(${escapeHtml(lesson.courseTitle)} · ${escapeHtml(lesson.moduleTitle)})</span></li>`,
        )
        .join('');
      return `<h3 style="margin:20px 0 6px;">${escapeHtml(student.studentName)} — Week ${student.week}</h3>
<p style="margin:0 0 6px;">${student.completedCount} of ${student.dueCount} due lessons completed; <strong>${student.incompleteCount} not completed</strong>:</p>
<ul style="margin:0; padding-left:20px;">${items}</ul>`;
    })
    .join('');
  return `<h2>End-of-week student progress</h2>
<p>Hi ${escapeHtml(digest.holderName)},</p>
<p>What was due in the week that just ended, and what was not completed:</p>
${sections}
<p style="margin-top:20px;">Open your Program Holder portal to see each student&rsquo;s lessons and pace.</p>`;
}

const DAY_MS = 86_400_000;

/**
 * Idempotency period key for one holder's digest: the Monday (YYYY-MM-DD,
 * UTC date math on the caller's date-only string) of the calendar week
 * containing `today`. The weekly cron runs in the Monday slot, so one
 * period key covers exactly one scheduled run week; a manual re-run in
 * the same week dedupes against the rows the first run enqueued.
 */
export function digestPeriodKey(holderId: string, today: string): string {
  const dateOnly = /^\d{4}-\d{2}-\d{2}/.test(today) ? today.slice(0, 10) : new Date().toISOString().slice(0, 10);
  const ms = Date.parse(`${dateOnly}T00:00:00Z`);
  const dow = new Date(ms).getUTCDay(); // 0 = Sunday
  const daysSinceMonday = (dow + 6) % 7;
  const monday = new Date(ms - daysSinceMonday * DAY_MS).toISOString().slice(0, 10);
  return `holder-weekly-digest:${holderId}:${monday}`;
}
