import { describe, it, expect, vi, beforeEach } from 'vitest';

const paris = vi.hoisted(() => ({
  record: vi.fn().mockResolvedValue(undefined),
  reportCourseBlock: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/ai/runtime/supervision', () => ({ recordParisObservation: paris.record }));

vi.mock('@/lib/lms/lesson-requirements', () => ({ reportCourseBlockToParis: paris.reportCourseBlock }));

import { checkCompetencyGate, requiredPracticalBlockers } from '@/lib/lms/competency-gate';

// Minimal chainable fake for the three tables the gate reads.
function fakeDb({ lesson, approvedSubmissions = [], practicals = [] }: any) {
  return {
    from(table: string) {
      const chain: any = {
        select: () => chain,
        eq: () => chain,
        in: () => chain,
        order: () => chain,
        maybeSingle: async () => ({
          data: table === 'course_lessons' ? lesson : null,
          error: null,
        }),
        then: (resolve: any) =>
          resolve({
            data: table === 'step_submissions' ? approvedSubmissions : practicals,
            error: null,
          }),
      };
      return chain;
    },
  };
}

const unconfiguredLesson = {
  practical_required: true,
  competency_checks: [],
  content_json: {},
};

describe('competency gate — unconfigured practical (over-blocking fix, Dec 9 2026)', () => {
  beforeEach(() => {
    paris.record.mockClear();
    paris.reportCourseBlock.mockClear();
  });

  it('allows the learner and routes the configuration error to PARIS when no rubric keys exist', async () => {
    const db: any = fakeDb({ lesson: unconfiguredLesson });
    const result = await checkCompetencyGate(db, { userId: 'user-1', lessonId: 'lesson-1' });
    expect(result).toEqual({ allowed: true, missingKeys: [], applicable: false });
    expect(paris.record).toHaveBeenCalledTimes(1);
    expect(paris.record).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'lms.competency_gate.unconfigured',
        correlationId: 'lesson-1',
        actorId: 'user-1',
      }),
    );
  });

  it('can defer the advisory write until after the completion response', async () => {
    const deferObservation = vi.fn<(write: () => Promise<void>) => void>();
    const result = await checkCompetencyGate(fakeDb({ lesson: unconfiguredLesson }) as any, {
      userId: 'user-1', lessonId: 'lesson-1', deferObservation,
    });
    expect(result.allowed).toBe(true);
    expect(paris.record).not.toHaveBeenCalled();
    expect(paris.reportCourseBlock).not.toHaveBeenCalled();
    await deferObservation.mock.calls[0][0]();
    expect(paris.reportCourseBlock).toHaveBeenCalledWith(expect.objectContaining({
      fingerprint: 'lesson-block:lesson-1:practical-rubric-missing',
      candidate: { kind: 'lesson_practical_rubric_missing', lessonId: 'lesson-1' },
    }));
    expect(paris.record).toHaveBeenCalledTimes(1);
  });

  it('holds course and certificate completion while the required rubric is missing', async () => {
    const db: any = fakeDb({ lesson: unconfiguredLesson });
    expect(await requiredPracticalBlockers(db, 'user-1', ['lesson-1'])).toEqual([
      'School staff need to configure the rubric for 1 required practical lesson(s)',
    ]);
    expect(paris.record).not.toHaveBeenCalled();
    expect(paris.reportCourseBlock).not.toHaveBeenCalled();
  });

  it('treats checks without instructor-signoff flags as unconfigured too', async () => {
    const db: any = fakeDb({
      lesson: {
        practical_required: true,
        competency_checks: [{ key: 'observation-only' }],
        content_json: {},
      },
    });
    const result = await checkCompetencyGate(db, { userId: 'user-1', lessonId: 'lesson-1' });
    expect(result).toEqual({ allowed: true, missingKeys: [], applicable: false });
    expect(paris.record).toHaveBeenCalledTimes(1);
  });

  it('still blocks a configured practical whose sign-offs are missing', async () => {
    const db: any = fakeDb({
      lesson: {
        practical_required: true,
        competency_checks: [],
        content_json: { competencyId: 'safe-work' },
      },
    });
    const result = await checkCompetencyGate(db, { userId: 'user-1', lessonId: 'lesson-1' });
    expect(result).toEqual({ allowed: false, missingKeys: ['safe-work'], applicable: true });
    expect(paris.record).not.toHaveBeenCalled();
  });

  it('allows a configured practical once the sign-off is approved', async () => {
    const db: any = fakeDb({
      lesson: {
        practical_required: true,
        competency_checks: [],
        content_json: { competencyId: 'safe-work' },
      },
      approvedSubmissions: [{ competency_key: 'safe-work' }],
    });
    const result = await checkCompetencyGate(db, { userId: 'user-1', lessonId: 'lesson-1' });
    expect(result).toEqual({ allowed: true, missingKeys: [], applicable: true });
    expect(paris.record).not.toHaveBeenCalled();
  });

  it('stays not-applicable when the lesson has no practical requirement', async () => {
    const db: any = fakeDb({
      lesson: { practical_required: false, competency_checks: [], content_json: {} },
    });
    const result = await checkCompetencyGate(db, { userId: 'user-1', lessonId: 'lesson-1' });
    expect(result).toEqual({ allowed: true, missingKeys: [], applicable: false });
    expect(paris.record).not.toHaveBeenCalled();
  });
});
