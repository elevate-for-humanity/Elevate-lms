import { describe, it, expect, vi, beforeEach } from 'vitest';

const paris = vi.hoisted(() => ({ record: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/ai/runtime/supervision', () => ({ recordParisObservation: paris.record }));

import { checkCompetencyGate } from '@/lib/lms/competency-gate';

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
