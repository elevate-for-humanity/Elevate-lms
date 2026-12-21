import { describe, expect, it } from 'vitest';
import { buildEnrollmentLessonDetail, type CourseStructure } from '@/lib/program-holder/lesson-detail';
import { computePace } from '@/lib/program-holder/pace';
import {
  buildHolderWeeklyDigest,
  buildStudentWeekDigest,
  digestPeriodKey,
  digestSubject,
  evaluatedWeekNumber,
  renderWeeklyDigestHtml,
  renderWeeklyDigestText,
  type DigestStudentInput,
} from '@/lib/program-holder/weekly-digest';

const START = '2026-01-05'; // Monday

function makeStudent(
  name: string,
  lessonCount: number,
  completedIds: string[],
  opts: { today: string; holderLessonsPerWeek?: number | null; startDate?: string | null },
): DigestStudentInput {
  const lessons = Array.from({ length: lessonCount }, (_, i) => ({
    lessonId: `lesson-${i + 1}`,
    title: `Lesson ${i + 1}`,
  }));
  const course: CourseStructure = {
    courseId: 'course-1',
    title: 'Bookkeeping',
    modules: [{ moduleId: 'mod-1', title: 'Foundations', lessons }],
  };
  const enrollmentId = `enroll-${name}`;
  const detail = buildEnrollmentLessonDetail({
    enrollment: { id: enrollmentId, user_id: `user-${name}` },
    courses: [course],
    progressRows: completedIds.map((lessonId) => ({
      user_id: `user-${name}`,
      lesson_id: lessonId,
      completed: true,
      completed_at: '2026-01-06T00:00:00Z',
    })),
    weekWindow: null,
  });
  const pace = computePace({
    totalLessons: lessonCount,
    holderLessonsPerWeek: opts.holderLessonsPerWeek ?? null,
    startDate: opts.startDate === undefined ? START : opts.startDate,
    today: opts.today,
  });
  return { enrollmentId, studentName: name, detail, pace };
}

describe('evaluatedWeekNumber — only completed pace weeks are reported', () => {
  it('is 0 during week 1 and before the start date', () => {
    const during = makeStudent('A', 16, [], { today: '2026-01-11' });
    expect(evaluatedWeekNumber(during.pace)).toBe(0);
    const before = makeStudent('A', 16, [], { today: '2026-01-04' });
    expect(evaluatedWeekNumber(before.pace)).toBe(0);
  });

  it('advances exactly on the week boundary', () => {
    // Sunday of week 2: week 1 is the last completed week.
    expect(evaluatedWeekNumber(makeStudent('A', 16, [], { today: '2026-01-18' }).pace)).toBe(1);
    // Monday starting week 3: week 2 has now completed.
    expect(evaluatedWeekNumber(makeStudent('A', 16, [], { today: '2026-01-19' }).pace)).toBe(2);
  });

  it('caps at the final week once the schedule has run out', () => {
    const past = makeStudent('A', 4, [], { today: '2026-03-01' });
    expect(past.pace.status).toBe('past_schedule');
    expect(evaluatedWeekNumber(past.pace)).toBe(past.pace.scheduleWeeks);
  });

  it('is 0 without lessons or a start date', () => {
    expect(evaluatedWeekNumber(makeStudent('A', 0, [], { today: '2026-02-01' }).pace)).toBe(0);
    expect(
      evaluatedWeekNumber(makeStudent('A', 16, [], { today: '2026-02-01', startDate: null }).pace),
    ).toBe(0);
  });
});

describe('buildStudentWeekDigest — due vs done for the week that just ended', () => {
  it('reports week 1 dues and the incomplete subset on the Monday after', () => {
    // 16 lessons, default pace = 2/week. Week 1 due: lessons 1-2.
    const student = makeStudent('Kim', 16, ['lesson-1'], { today: '2026-01-12' });
    const entry = buildStudentWeekDigest(student);
    expect(entry).not.toBeNull();
    expect(entry!.week).toBe(1);
    expect(entry!.weekStartsOn).toBe('2026-01-05');
    expect(entry!.weekEndsOn).toBe('2026-01-12');
    expect(entry!.dueCount).toBe(2);
    expect(entry!.completedCount).toBe(1);
    expect(entry!.incompleteCount).toBe(1);
    expect(entry!.incompleteLessons.map((lesson) => lesson.lessonId)).toEqual(['lesson-2']);
    expect(entry!.incompleteLessons[0]).toMatchObject({
      title: 'Lesson 2',
      courseTitle: 'Bookkeeping',
      moduleTitle: 'Foundations',
      state: 'untouched',
    });
  });

  it('moves to week 2 dues across the next boundary, ignoring week 1 leftovers', () => {
    const student = makeStudent('Kim', 16, ['lesson-1', 'lesson-2', 'lesson-3'], {
      today: '2026-01-19',
    });
    const entry = buildStudentWeekDigest(student);
    expect(entry!.week).toBe(2);
    expect(entry!.dueCount).toBe(2);
    expect(entry!.completedCount).toBe(1);
    expect(entry!.incompleteLessons.map((lesson) => lesson.lessonId)).toEqual(['lesson-4']);
  });

  it('counts an opened-but-unfinished due lesson as incomplete', () => {
    const student = makeStudent('Kim', 16, [], { today: '2026-01-12' });
    student.detail.courses[0].modules[0].lessons[0].state = 'opened';
    const entry = buildStudentWeekDigest(student);
    expect(entry!.incompleteCount).toBe(2);
    expect(entry!.incompleteLessons[0].state).toBe('opened');
  });

  it('uses the holder-set pace instead of the 8-week default', () => {
    const student = makeStudent('Kim', 20, ['lesson-1', 'lesson-2'], {
      today: '2026-01-12',
      holderLessonsPerWeek: 5,
    });
    const entry = buildStudentWeekDigest(student);
    expect(entry!.dueCount).toBe(5);
    expect(entry!.completedCount).toBe(2);
    expect(entry!.incompleteCount).toBe(3);
  });

  it('reports the final week for a past-schedule student with lessons left', () => {
    const student = makeStudent('Kim', 4, ['lesson-1', 'lesson-2', 'lesson-3'], {
      today: '2026-03-01',
    });
    const entry = buildStudentWeekDigest(student);
    // Default pace for 4 lessons is 1/week over 4 weeks; the final week
    // (week 4) is the one evaluated once the schedule has run out.
    expect(entry!.week).toBe(4);
    expect(entry!.dueCount).toBe(1);
    expect(entry!.incompleteLessons.map((lesson) => lesson.lessonId)).toEqual(['lesson-4']);
  });

  it('returns null when nothing was due yet (no completed week / no lessons)', () => {
    expect(buildStudentWeekDigest(makeStudent('Kim', 16, [], { today: '2026-01-08' }))).toBeNull();
    expect(buildStudentWeekDigest(makeStudent('Kim', 0, [], { today: '2026-02-01' }))).toBeNull();
    expect(
      buildStudentWeekDigest(makeStudent('Kim', 16, [], { today: '2026-01-04' })),
    ).toBeNull();
  });
});

describe('buildHolderWeeklyDigest — one digest per holder', () => {
  it('produces no digest when every student is caught up', () => {
    const caughtUp = makeStudent('Kim', 16, ['lesson-1', 'lesson-2'], { today: '2026-01-12' });
    const digest = buildHolderWeeklyDigest({
      holderId: 'holder-1',
      holderName: 'Carlina',
      students: [caughtUp],
    });
    expect(digest.hasIncomplete).toBe(false);
    expect(digest.students).toEqual([]);
    expect(digest.totalIncomplete).toBe(0);
  });

  it('omits caught-up and not-yet-due students, keeping only incomplete ones', () => {
    const behind = makeStudent('Kim', 16, ['lesson-1'], { today: '2026-01-12' });
    const caughtUp = makeStudent('Alta', 16, ['lesson-1', 'lesson-2'], { today: '2026-01-12' });
    const notDue = makeStudent('New', 16, [], { today: '2026-01-08' });
    const digest = buildHolderWeeklyDigest({
      holderId: 'holder-1',
      holderName: 'Carlina',
      students: [behind, caughtUp, notDue],
    });
    expect(digest.students.map((student) => student.studentName)).toEqual(['Kim']);
  });

  it('aggregates multiple students into one digest with totals', () => {
    const a = makeStudent('Kim', 16, [], { today: '2026-01-12' });
    const b = makeStudent('Alta', 16, ['lesson-1'], { today: '2026-01-12' });
    const digest = buildHolderWeeklyDigest({
      holderId: 'holder-1',
      holderName: 'Carlina',
      students: [a, b],
    });
    expect(digest.hasIncomplete).toBe(true);
    expect(digest.students).toHaveLength(2);
    expect(digest.totalDue).toBe(4);
    expect(digest.totalCompleted).toBe(1);
    expect(digest.totalIncomplete).toBe(3);
    expect(digestSubject(digest)).toBe(
      'Weekly progress: 3 lessons not completed across 2 students',
    );
  });

  it('renders text and HTML bodies naming each incomplete lesson', () => {
    const a = makeStudent('Kim', 16, [], { today: '2026-01-12' });
    const digest = buildHolderWeeklyDigest({
      holderId: 'holder-1',
      holderName: 'Carlina',
      students: [a],
    });
    const text = renderWeeklyDigestText(digest);
    expect(text).toContain('Kim — Week 1: 0 of 2 due lessons completed; 2 not completed:');
    expect(text).toContain('Lesson 1 (Bookkeeping · Foundations)');
    expect(text).toContain('Lesson 2 (Bookkeeping · Foundations)');
    const html = renderWeeklyDigestHtml(digest);
    expect(html).toContain('Kim — Week 1');
    expect(html).toContain('Lesson 2');
  });

  it('escapes HTML in student and lesson names', () => {
    const a = makeStudent('Kim <script>', 16, [], { today: '2026-01-12' });
    const digest = buildHolderWeeklyDigest({
      holderId: 'holder-1',
      holderName: 'Carlina',
      students: [a],
    });
    const html = renderWeeklyDigestHtml(digest);
    expect(html).not.toContain('<script>');
    expect(html).toContain('Kim &lt;script&gt;');
  });
});

describe('digestPeriodKey — one key per holder per calendar week', () => {
  it('keys the Monday of the run week', () => {
    expect(digestPeriodKey('holder-1', '2026-01-12')).toBe('holder-weekly-digest:holder-1:2026-01-12');
    expect(digestPeriodKey('holder-1', '2026-01-14')).toBe('holder-weekly-digest:holder-1:2026-01-12');
    expect(digestPeriodKey('holder-1', '2026-01-18')).toBe('holder-weekly-digest:holder-1:2026-01-12');
    expect(digestPeriodKey('holder-1', '2026-01-19')).toBe('holder-weekly-digest:holder-1:2026-01-19');
  });

  it('differs per holder', () => {
    expect(digestPeriodKey('holder-2', '2026-01-12')).not.toBe(
      digestPeriodKey('holder-1', '2026-01-12'),
    );
  });
});
