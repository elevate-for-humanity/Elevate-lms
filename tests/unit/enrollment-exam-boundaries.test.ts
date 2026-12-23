import { describe, it, expect, vi, beforeEach } from 'vitest';
const state = vi.hoisted(() => ({ db: null as any, verification: { error: { code: 'P0001' } } as any, schedule: { error: { code: 'P0001' } } as any }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: vi.fn(async () => null) }));
vi.mock('@/lib/intake/public-request', () => ({
  clean: (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : '',
  requireUser: vi.fn(async () => ({ user: { id: 'student-a', email: 'student@example.invalid' } })),
  requireDb: vi.fn(async () => ({ db: state.db })), notifyMailbox: vi.fn(async () => {}),
}));
vi.mock('@/lib/admin/guards', () => ({ apiRequireTestingCenter: vi.fn(async () => ({ id: 'staff-a' })) }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: vi.fn(async () => state.db) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn() } }));
import { POST as requestExam } from '../../apps/marketing/app/api/certiport-exam/request/route';
import { POST as assignVoucher } from '../../apps/admin/app/api/admin/testing/certiport-requests/[requestId]/voucher/route';
import { POST as scheduleExam } from '../../apps/admin/app/api/admin/exam-authorizations/[authId]/schedule/route';
import { notifyMailbox } from '@/lib/intake/public-request';
import { bookkeepingQuickbooksBlueprint } from '@/lib/curriculum/blueprints/bookkeeping-quickbooks';
import { entrepreneurshipBlueprint } from '@/lib/curriculum/blueprints/entrepreneurship';
import { itHelpDeskBlueprint } from '@/lib/curriculum/blueprints/it-help-desk';
import { getCertiportExamsForProgram, getExamDetails, getProgramsForExam } from '@/lib/partners/certiport';
const enrollmentId = '00000000-0000-4000-8000-000000000001';
const selectionId = '00000000-0000-4000-8000-000000000002';
const verified = { id: selectionId, provider: 'certiport', exam_code: 'ICBP', enrollment_id: enrollmentId, course_id: 'course-a' };
function fixture(results: Record<string, any> = {}) {
  const insert = vi.fn(() => query); const update = vi.fn(() => query);
  const query: any = { select: vi.fn(() => query), eq: vi.fn(() => query), in: vi.fn(() => query),
    order: vi.fn(() => query), limit: vi.fn(() => query), insert, update,
    maybeSingle: vi.fn(async () => results.current ?? { data: null }), single: vi.fn(async () => results.inserted ?? { data: { id: 'request-a' } }),
    then: (resolve: any, reject: any) => Promise.resolve({}).then(resolve, reject) };
  const profileQuery = { select: () => profileQuery, eq: () => profileQuery, maybeSingle: async () => ({ data: null }) };
  const enrollmentQuery = { select: () => enrollmentQuery, eq: () => enrollmentQuery, maybeSingle: async () => ({ data: { id: enrollmentId, course_id: 'course-a', program_slug: 'bookkeeping', funding_source: 'SELF_PAY' } }) };
  return { from: vi.fn((table: string) => table === 'profiles' ? profileQuery : table === 'program_enrollments' ? enrollmentQuery : query), insert, update,
    rpc: vi.fn(async (name: string) => name === 'verify_exam_selection' ? state.verification : state.schedule) };
}
const request = (body: unknown) => new Request('https://example.invalid/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const choose = (patch = {}) => request({ examCode: 'ICBP', enrollmentId, selectionId, ...patch });
beforeEach(() => { vi.clearAllMocks(); state.db = fixture(); state.verification = { error: { code: 'P0001' } }; state.schedule = { error: { code: 'P0001' } }; });
describe('authoritative exam request boundary', () => {
  it('requires a verified selection before database access', async () => {
    expect((await requestExam(request({ examCode: 'ICBP', enrollmentId }))).status).toBe(400);
    expect(state.db.from).not.toHaveBeenCalled(); expect(state.db.rpc).not.toHaveBeenCalled();
  });
  it.each(['ICBP','ESB','QBOCU'])('rejects unverified %s without insert or notification', async examCode => {
    expect((await requestExam(choose({ examCode }))).status).toBe(422);
    expect(state.db.insert).not.toHaveBeenCalled(); expect(notifyMailbox).not.toHaveBeenCalled();
  });
  it('rechecks selection owner through the database RPC', async () => {
    await requestExam(choose());
    expect(state.db.rpc).toHaveBeenCalledWith('verify_exam_selection', { p_id: selectionId, p_student_id: 'student-a' });
  });
  it('rejects client exam/enrollment mismatch against the verified selection', async () => {
    state.verification = { data: verified };
    expect((await requestExam(choose({ examCode: 'QBOCU' }))).status).toBe(422);
    expect((await requestExam(choose({ enrollmentId: selectionId }))).status).toBe(422);
    expect(state.db.insert).not.toHaveBeenCalled();
  });
  it('normalizes the known QBO alias, but never substitutes ICBP', async () => {
    state.verification = { data: { ...verified, exam_code: 'QBOCU' } };
    expect((await requestExam(choose({ examCode: 'QB-ONLINE' }))).status).toBe(201);
    expect(state.db.insert).toHaveBeenCalledWith(expect.objectContaining({ exam_code: 'QBOCU' }));
  });
  it('rejects prototype catalog keys', async () => {
    expect((await requestExam(choose({ examCode: '__proto__' }))).status).toBe(400);
    expect(state.db.rpc).not.toHaveBeenCalled();
  });
  it('does not retry an unbound insert when the schema is unavailable', async () => {
    state.verification = { data: verified }; state.db = fixture({ inserted: { error: { code: '42703' } } });
    expect((await requestExam(choose())).status).toBe(503);
    expect(state.db.insert).toHaveBeenCalledTimes(1); expect(notifyMailbox).not.toHaveBeenCalled();
  });
  it('preserves existing valid voucher requests', async () => {
    state.verification = { data: verified }; state.db = fixture({ current: { data: { id: 'existing', status: 'voucher_assigned' } } });
    expect((await requestExam(choose())).status).toBe(409);
    expect(state.db.insert).not.toHaveBeenCalled(); expect(state.db.update).not.toHaveBeenCalled();
  });
  it('inserts only server-verified enrollment, course, exam and student identity', async () => {
    state.verification = { data: verified };
    expect((await requestExam(choose({ courseId: 'forged', userId: 'forged' }))).status).toBe(201);
    expect(state.db.insert).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'student-a', course_id: 'course-a', selection_id: selectionId, enrollment_id: enrollmentId, exam_code: 'ICBP' }));
  });
});
describe('atomic scheduling boundary', () => {
  it('denies an incompatible selection through the single transaction RPC', async () => {
    state.db = fixture({ current: { data: { id: 'auth-a', status: 'authorized', user_id: 'student-a', program_id: 'program-a' } } });
    expect((await scheduleExam(request({ scheduled_date: '2027-01-05' }), { params: Promise.resolve({ authId: 'auth-a' }) })).status).toBe(422);
    expect(state.db.rpc).toHaveBeenCalledWith('schedule_verified_exam', expect.objectContaining({ p_auth_id: 'auth-a' }));
    expect(state.db.insert).not.toHaveBeenCalled(); expect(state.db.update).not.toHaveBeenCalled();
  });
});
it('all mapped blueprints share one integration registry and every target resolves', () => {
  for (const blueprint of [bookkeepingQuickbooksBlueprint, entrepreneurshipBlueprint, itHelpDeskBlueprint]) {
    const codes = getCertiportExamsForProgram(blueprint.programSlug); expect(blueprint.certiportExamCodes).toEqual(codes);
    for (const code of codes) expect(getExamDetails(code as any)).toBeTruthy();
  }
  expect(getProgramsForExam('QB-ONLINE')).toContain('bookkeeping');
  expect(getProgramsForExam('QB-DESKTOP')).not.toContain('bookkeeping');
  expect(getCertiportExamsForProgram('entrepreneurship')).toEqual(['ESB-V2-US']);
});

describe('authoritative voucher assignment boundary', () => {
  const params = { params: Promise.resolve({ requestId: 'request-a' }) };
  const voucher = () => request({voucherCode:' fixture ',issuerEvidence:' fixture evidence ',confirmUnused:true,expiresAt:'2099-01-01T00:00:00Z'});
  it('uses the atomic RPC and returns only the assigned request ID', async () => {
    state.schedule = { data: 'request-a' };
    const response = await assignVoucher(voucher(),params);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({success:true,requestId:'request-a'});
    expect(state.db.rpc).toHaveBeenCalledWith('assign_verified_exam_voucher',{p_request_id:'request-a',p_voucher_code:'fixture',p_issuer_evidence:'fixture evidence',p_expires_at:'2099-01-01T00:00:00Z',p_verified_by:'staff-a'});
    expect(state.db.from).not.toHaveBeenCalled();
  });
  it.each([['EXAM_VALIDATION_NOT_ACTIVE',503],['EXAM_VOUCHER_STATUS_INVALID',409],['EXAM_PAYMENT_EVIDENCE_REQUIRED',422],['EXAM_FUNDING_APPROVAL_REQUIRED',422]])('fails closed for %s',async (message,status)=>{
    state.schedule={error:{message}};
    expect((await assignVoucher(voucher(),params)).status).toBe(status);
    expect(state.db.from).not.toHaveBeenCalled();
  });
});
