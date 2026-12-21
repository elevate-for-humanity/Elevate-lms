import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { MANUFACTURING_COURSE_ID } from '@/lib/lms/manufacturing-workbook-contract';

const mocks = vi.hoisted(() => ({
  db: vi.fn(), user: vi.fn(), access: vi.fn(), enrollment: vi.fn(), record: vi.fn(),
}));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: mocks.db }));
vi.mock('@/lib/auth', () => ({ getCurrentUser: mocks.user }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: vi.fn(async () => null) }));
vi.mock('@/lib/audit/withApiAudit', () => ({ withApiAudit: (_path: string, handler: any) => handler }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));
vi.mock('@/lib/services/exam-eligibility', () => ({ checkEligibilityAndAuthorize: vi.fn() }));
vi.mock('@/lib/config/platform-config', () => ({ PLATFORM_DEFAULTS: {} }));
vi.mock('@/lib/lms/engine', () => ({
  recordStepCompletion: mocks.record, recordStepUncompletion: vi.fn(), enforceCheckpointGate: vi.fn(async () => {}),
}));
vi.mock('@/lib/lms/access-control', () => ({ assertLessonAccess: mocks.access, accessErrorResponse: vi.fn() }));
vi.mock('@/lib/enrollment/resolve-course-enrollment', () => ({ resolveCourseEnrollment: mocks.enrollment }));
vi.mock('@/lib/lms/competency-gate', () => ({ checkCompetencyGate: vi.fn(async () => ({ allowed: true })) }));
vi.mock('@/lib/lms/lesson-requirements', () => ({ checkRequiredLessonWork: vi.fn(async () => ({ allowed: true })) }));
vi.mock('@/lib/ojt/canCompleteLesson', () => ({ canCompleteLesson: vi.fn(async () => true) }));

import { POST } from '@/apps/lms/app/api/lessons/[lessonId]/complete/route';

function database(assessment = true) {
  const reads: Array<{ table: string; columns?: string; filters: Array<[string, unknown]> }> = [];
  const lesson = {
    id: 'lesson', course_id: MANUFACTURING_COURSE_ID, module_id: 'module',
    title: 'Manufacturing — Final Assessment', slug: assessment ? 'course-assessment' : 'forklift-01',
    lesson_type: assessment ? 'exam' : 'lesson', is_required: true, content_json: null,
  };
  return {
    reads,
    from(table: string) {
      const read = { table, columns: '', filters: [] as Array<[string, unknown]> };
      reads.push(read);
      const query: any = {
        select: (columns: string) => { read.columns = columns; return query; },
        eq: (field: string, value: unknown) => { read.filters.push([field, value]); return query; },
        limit: () => query,
        maybeSingle: async () => ({ data: table === 'course_lessons' ? lesson : table === 'digital_workbooks' ? { id: 'workbook' } : null, error: null }),
      };
      return query;
    },
  };
}
const complete = () => POST(new NextRequest('https://app.example/api/lessons/lesson/complete', {
  method: 'POST', body: JSON.stringify({ timeSpentSeconds: 60 }),
}), { params: Promise.resolve({ lessonId: 'lesson' }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.mockResolvedValue({ id: 'learner' });
  mocks.access.mockResolvedValue(undefined);
  mocks.enrollment.mockResolvedValue({ status: 'active' });
});

describe('manufacturing cumulative assessment completion through the real workbook policy', () => {
  it('reaches and enforces the existing passed-assessment requirement without inventing a workbook chapter', async () => {
    const db = database(); mocks.db.mockResolvedValue(db);
    const result = await complete();
    expect(result.status).toBe(403);
    expect(await result.json()).toEqual({ error: 'Required assessment must be passed before marking this lesson complete' });
    expect(mocks.access).toHaveBeenCalledWith('learner', 'lesson');
    const score = db.reads.find((read) => read.table === 'checkpoint_scores');
    expect(score?.filters).toEqual(expect.arrayContaining([
      ['user_id', 'learner'], ['course_id', MANUFACTURING_COURSE_ID], ['lesson_id', 'lesson'], ['passed', true],
    ]));
    expect(db.reads.some((read) => read.table.startsWith('digital_workbook'))).toBe(false);
    expect(mocks.record).not.toHaveBeenCalled();
  });
  it('still refuses completion when an authored lesson workbook chapter is missing', async () => {
    const db = database(false); mocks.db.mockResolvedValue(db);
    const result = await complete();
    expect(result.status).toBe(500);
    expect(await result.json()).toEqual({ error: 'Failed to complete lesson' });
    expect(db.reads.some((read) => read.table === 'digital_workbook_sections')).toBe(true);
    expect(mocks.record).not.toHaveBeenCalled();
  });
  it('retains authentication before lesson and workbook reads', async () => {
    mocks.user.mockResolvedValue(null);
    const result = await complete();
    expect(result.status).toBe(401);
    expect(mocks.db).not.toHaveBeenCalled();
    expect(mocks.record).not.toHaveBeenCalled();
  });
  it('a funding-verification-pending enrollment is NOT denied for funding (owner directive, Dec 14, 2026)', async () => {
    // Funding verification is a staff/agency back-office matter and never
    // gates a student's progress. The request must flow past the enrollment
    // gate exactly like an active enrollment and be judged only by the
    // coursework rules — here, the passed-assessment requirement.
    const db = database(); mocks.db.mockResolvedValue(db);
    mocks.enrollment.mockResolvedValue({ status: 'pending_funding_verification' });
    const result = await complete();
    expect(result.status).toBe(403);
    expect(await result.json()).toEqual({ error: 'Required assessment must be passed before marking this lesson complete' });
    const score = db.reads.find((read) => read.table === 'checkpoint_scores');
    expect(score).toBeDefined();
    expect(mocks.record).not.toHaveBeenCalled();
  });
});
