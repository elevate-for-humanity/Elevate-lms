import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const progressClient = readFileSync(
  'apps/lms/app/lms/courses/[courseId]/lessons/[lessonId]/LessonProgressClient.tsx',
  'utf8',
);
const lessonPage = readFileSync(
  'apps/lms/app/lms/courses/[courseId]/lessons/[lessonId]/page.tsx',
  'utf8',
);

describe('bookkeeping timed readiness delivery', () => {
  it('passes the canonical readiness policy into the learner assessment', () => {
    expect(lessonPage).toContain(
      "timeLimitMinutes={Number((lesson.content_json as any)?.readinessPolicy?.durationMinutes) || null}",
    );
  });

  it('starts the timer only after the learner explicitly begins the attempt', () => {
    expect(progressClient).toContain('Start timed assessment');
    expect(progressClient).toContain('setTimedExamStarted(true)');
    expect(progressClient).toContain('Time remaining: {formatStudyTime(secondsRemaining)}');
  });

  it('blocks submission after time expires and offers a fresh rotated attempt', () => {
    expect(progressClient).toContain('disabled={saving || completed || timeExpired}');
    expect(progressClient).toContain('Time expired. Start a new timed attempt before submitting.');
    expect(progressClient).toContain('Start a new timed attempt');
    expect(progressClient).toContain('setQuickCheckAttempt((attempt) => attempt + 1)');
  });
});
