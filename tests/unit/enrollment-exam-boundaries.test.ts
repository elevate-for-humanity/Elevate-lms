import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({ db: null as any, eligibility: { ok: false, reason: 'exam_course_mismatch', status: 422 } as any }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: vi.fn(async () => null) }));
vi.mock('@/lib/intake/public-request', () => ({
  clean: (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : '',
  requireUser: vi.fn(async () => ({ user: { id: 'student-a', email: 'student@example.invalid' } })),
  requireDb: vi.fn(async () => ({ db: state.db })),
  notifyMailbox: vi.fn(async () => {}),
}));
vi.mock('@/lib/testing/enrollment-exam-loader', () => ({
  loadCertiportExamEligibility: vi.fn(async () => state.eligibility),
  loadCredentialExamEligibility: vi.fn(async () => state.eligibility),
}));
vi.mock('@/lib/admin/guards', () => ({ apiRequireTestingCenter: vi.fn(async () => ({ id: 'staff-a' })) }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: vi.fn(async () => state.db) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn() } }));
import { POST as requestExam } from '../../apps/marketing/app/api/certiport-exam/request/route';
import { POST as scheduleExam } from '../../apps/admin/app/api/admin/exam-authorizations/[authId]/schedule/route';
import { loadCertiportExamEligibility } from '@/lib/testing/enrollment-exam-loader';
import { notifyMailbox } from '@/lib/intake/public-request';

function fixture(results: Record<string, any>) {
  const insert = vi.fn(() => query);
  const update = vi.fn(() => query);
  const query: any = { select: vi.fn(() => query), eq: vi.fn(() => query), in: vi.fn(() => query),
    order: vi.fn(() => query), limit: vi.fn(() => query), insert, update,
    maybeSingle: vi.fn(async () => results.current), single: vi.fn(async () => results.inserted),
    then: (resolve: any, reject: any) => Promise.resolve({}).then(resolve, reject) };
  return { from: vi.fn(() => query), insert, update };
}
const enrollmentId = '00000000-0000-4000-8000-000000000001';
const makeRequest = (body: unknown) => new Request('https://example.invalid/api', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});

beforeEach(() => { vi.clearAllMocks(); state.db = fixture({}); state.eligibility = { ok: false, reason: 'exam_course_mismatch', status: 422 }; });
describe('exam request write boundary', () => {
  it('rejects missing enrollment before database access', async () => {
    expect((await requestExam(makeRequest({ examCode: 'ICBP' }))).status).toBe(400);
    expect(state.db.from).not.toHaveBeenCalled();
  });
  it.each(['ESB', 'QBOCU'])('rejects unverified %s before insert or notification', async examCode => {
    expect((await requestExam(makeRequest({ examCode, enrollmentId }))).status).toBe(422);
    expect(state.db.insert).not.toHaveBeenCalled();
    expect(notifyMailbox).not.toHaveBeenCalled();
  });
  it('propagates lookup unavailability without writing', async () => {
    state.eligibility = { ok: false, reason: 'enrollment_lookup_unavailable', status: 503 };
    expect((await requestExam(makeRequest({ examCode: 'ICBP', enrollmentId }))).status).toBe(503);
    expect(state.db.insert).not.toHaveBeenCalled();
  });
  it('normalizes only the known legacy QBO code before eligibility validation', async () => {
    await requestExam(makeRequest({ examCode: 'QB-ONLINE', enrollmentId }));
    expect(loadCertiportExamEligibility).toHaveBeenCalledWith(state.db, 'student-a', enrollmentId, 'QBOCU');
  });
  it('rejects prototype catalog keys', async () => {
    expect((await requestExam(makeRequest({ examCode: '__proto__', enrollmentId }))).status).toBe(400);
    expect(loadCertiportExamEligibility).not.toHaveBeenCalled();
  });
  it('does not use the old unbound insert fallback on schema drift', async () => {
    state.eligibility = { ok: true, enrollment: { id: enrollmentId, program_slug: 'bookkeeping', course_id: 'course-a', funding_source: 'SELF_PAY' } };
    state.db = fixture({ current: { data: null }, inserted: { error: { code: '42703' } } });
    expect((await requestExam(makeRequest({ examCode: 'ICBP', enrollmentId }))).status).toBe(503);
    expect(state.db.insert).toHaveBeenCalledTimes(1);
    expect(notifyMailbox).not.toHaveBeenCalled();
  });
  it('preserves existing valid voucher requests', async () => {
    state.eligibility = { ok: true, enrollment: { id: enrollmentId } };
    state.db = fixture({ current: { data: { id: 'existing', status: 'voucher_assigned' } } });
    expect((await requestExam(makeRequest({ examCode: 'ICBP', enrollmentId }))).status).toBe(409);
    expect(state.db.insert).not.toHaveBeenCalled();
    expect(state.db.update).not.toHaveBeenCalled();
  });
  it('inserts the validated course and exact exam only after eligibility succeeds', async () => {
    state.eligibility = { ok: true, enrollment: { id: enrollmentId, program_slug: 'bookkeeping', course_id: 'course-a', funding_source: 'SELF_PAY' } };
    state.db = fixture({ current: { data: null }, inserted: { data: { id: 'request-a' } } });
    expect((await requestExam(makeRequest({ examCode: 'ICBP', enrollmentId, courseId: 'forged', userId: 'forged' }))).status).toBe(201);
    expect(state.db.insert).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'student-a', course_id: 'course-a', exam_code: 'ICBP' }));
  });
});
describe('all-provider schedule write boundary', () => {
  it('denies incompatible credential before scheduling or status update', async () => {
    state.db = fixture({ current: { data: { id: 'auth-a', status: 'authorized', user_id: 'student-a', program_id: 'program-a', credential_id: 'credential-a', enrollment_id: enrollmentId } } });
    const response = await scheduleExam(makeRequest({ scheduled_date: '2027-01-05' }), { params: Promise.resolve({ authId: 'auth-a' }) });
    expect(response.status).toBe(422);
    expect(state.db.insert).not.toHaveBeenCalled();
    expect(state.db.update).not.toHaveBeenCalled();
  });
});

import { bookkeepingQuickbooksBlueprint } from '@/lib/curriculum/blueprints/bookkeeping-quickbooks';
import { entrepreneurshipBlueprint } from '@/lib/curriculum/blueprints/entrepreneurship';
import { itHelpDeskBlueprint } from '@/lib/curriculum/blueprints/it-help-desk';
import { getCertiportExamsForProgram, getExamDetails, getProgramsForExam } from '@/lib/partners/certiport';
it('all mapped blueprints share the integration registry and every target resolves', () => {
  for (const blueprint of [bookkeepingQuickbooksBlueprint, entrepreneurshipBlueprint, itHelpDeskBlueprint]) {
    const codes = getCertiportExamsForProgram(blueprint.programSlug);
    expect(blueprint.certiportExamCodes).toEqual(codes);
    for (const code of codes) expect(getExamDetails(code as any)).toBeTruthy();
  }
  expect(getProgramsForExam('QB-ONLINE')).toContain('bookkeeping');
  expect(getProgramsForExam('QB-DESKTOP')).not.toContain('bookkeeping');
  expect(getCertiportExamsForProgram('entrepreneurship')).toEqual(['ESB-V2-US']);
});
