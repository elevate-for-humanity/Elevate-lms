import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
vi.mock('server-only', () => ({}));
vi.mock('@/lib/lms/competency-gate', () => ({ checkCompetencyGate: vi.fn() }));
import { checkCompetencyGate } from '@/lib/lms/competency-gate';
import { BOOKKEEPING_COURSE_ID } from '@/lib/lms/bookkeeping-workbook-contract';
import { BOOKKEEPING_FINAL_SLUG, BOOKKEEPING_REQUIRED_COMPETENCIES, checkBookkeepingFinalPrerequisites } from '@/lib/lms/bookkeeping-final-prerequisites';
const finalLesson = {
  course_id: BOOKKEEPING_COURSE_ID, slug: BOOKKEEPING_FINAL_SLUG,
  content_json: { assessmentRole: 'cumulative-final', practicalApprovalRequired: true, requiredInstructionalCompetencies: [...BOOKKEEPING_REQUIRED_COMPETENCIES] },
};
const makeRows = () => BOOKKEEPING_REQUIRED_COMPETENCIES.map((slug, index) => ({
  id: 'fixture-' + index, course_id: BOOKKEEPING_COURSE_ID, slug, is_required: true, is_published: true,
  practical_required: slug === 'icbp-capstone', requires_instructor_signoff: slug === 'icbp-capstone',
}));
const makeProgress = (rows = makeRows()) => rows.map(row => ({
  lesson_id: row.id, user_id: 'qa-learner', course_id: BOOKKEEPING_COURSE_ID, completed: true,
}));
function fixture(rows = makeRows(), progress = makeProgress(), failTable?: string) {
  return { from: vi.fn((table: string) => {
    let result: any[] = table === 'course_lessons' ? [...rows] : [...progress];
    const q: any = {
      select: () => q,
      eq: (key: string, value: unknown) => { result = result.filter(row => row[key] === value); return q; },
      in: (key: string, values: unknown[]) => { result = result.filter(row => values.includes(row[key])); return q; },
      then: (resolve: any) => Promise.resolve({ data: result, error: table === failTable ? Error('fixture DB unavailable') : null }).then(resolve),
    };
    return q;
  }) } as any;
}
describe('approved bookkeeping cumulative assessment prerequisites', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(checkCompetencyGate).mockResolvedValue({ applicable: true, allowed: true, missingKeys: [] });
  });
  it('allows the exact seventeen completed lessons only with canonical instructor approval', async () => {
    const db = fixture();
    expect(await checkBookkeepingFinalPrerequisites(db, 'qa-learner', finalLesson)).toEqual({ allowed: true });
    expect(checkCompetencyGate).toHaveBeenCalledWith(db, { userId: 'qa-learner', lessonId: makeRows().at(-1)?.id });
  });
  it('rejects any missing required lesson, another learner, or another course', async () => {
    for (const progress of [makeProgress().slice(1), makeProgress().map(row => ({ ...row, user_id: 'other' })), makeProgress().map(row => ({ ...row, course_id: 'other' }))]) {
      expect(await checkBookkeepingFinalPrerequisites(fixture(makeRows(), progress), 'qa-learner', finalLesson))
        .toMatchObject({ allowed: false, code: 'BOOKKEEPING_FINAL_LESSONS_REQUIRED' });
    }
    expect(checkCompetencyGate).not.toHaveBeenCalled();
  });
  it.each([{ applicable: true, allowed: false, missingKeys: ['icbp-capstone'] }, { applicable: false, allowed: true, missingKeys: [] }])('does not substitute completion progress for instructor approval: %j', async verdict => {
    vi.mocked(checkCompetencyGate).mockResolvedValue(verdict);
    expect(await checkBookkeepingFinalPrerequisites(fixture(), 'qa-learner', finalLesson)).toMatchObject({ allowed: false, code: 'BOOKKEEPING_FINAL_PRACTICAL_REQUIRED' });
  });
  it('fails closed on missing authored requirements or invalid canonical inventory', async () => {
    const rows = makeRows();
    for (const db of [fixture([...rows.slice(0,-1), { ...rows[0] }]), fixture(rows.map((row,i) => i === 0 ? { ...row, is_published: false } : row))]) {
      expect(await checkBookkeepingFinalPrerequisites(db, 'qa-learner', finalLesson)).toMatchObject({ allowed: false, code: 'BOOKKEEPING_FINAL_CONFIGURATION_REQUIRED' });
    }
    expect(await checkBookkeepingFinalPrerequisites(fixture(), 'qa-learner', { ...finalLesson, content_json: { ...finalLesson.content_json, requiredInstructionalCompetencies: [] } })).toMatchObject({ allowed: false, code: 'BOOKKEEPING_FINAL_CONFIGURATION_REQUIRED' });
  });
  it('does not fail open on unreadable progress', async () => {
    await expect(checkBookkeepingFinalPrerequisites(fixture(makeRows(), makeProgress(), 'lesson_progress'), 'qa-learner', finalLesson)).rejects.toThrow('fixture DB unavailable');
  });
  it('does not alter ordinary study access or unrelated courses', async () => {
    const db = fixture();
    expect(await checkBookkeepingFinalPrerequisites(db, 'qa-learner', { ...finalLesson, course_id: 'other' })).toEqual({ allowed: true });
    expect(await checkBookkeepingFinalPrerequisites(db, 'qa-learner', { ...finalLesson, slug: 'icbp-1-1', content_json: {} })).toEqual({ allowed: true });
    expect(db.from).not.toHaveBeenCalled();
  });
  it('enforces the same guard before assessment scoring and before completion writes', () => {
    const checkpoint = readFileSync('apps/lms/app/api/lessons/[lessonId]/checkpoint/route.ts', 'utf8');
    const completion = readFileSync('apps/lms/app/api/lessons/[lessonId]/complete/route.ts', 'utf8');
    for (const [source, later] of [[checkpoint, 'const score = scoreAnswers('], [completion, 'await recordStepCompletion(']]) {
      const gate = source.indexOf('await checkBookkeepingFinalPrerequisites(db, user.id, lesson)');
      expect(gate).toBeGreaterThan(-1);
      expect(source.indexOf(later)).toBeGreaterThan(gate);
    }
  });
});
