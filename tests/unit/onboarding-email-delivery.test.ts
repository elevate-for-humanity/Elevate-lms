// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  application: {} as any, applications: [] as any[], enrollment: { id: 'enrollment' } as any,
  enrollmentError: null as any, stampError: null as any, invalidUsers: [] as string[], writes: [] as any[], queries: [] as any[],
  send: vi.fn(), generate: vi.fn(), teams: vi.fn(), approve: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/admin/guards', () => ({ apiRequireAdmin: async () => ({ id: 'admin' }) }));
vi.mock('@/lib/admin/operational-profile-query', () => ({ excludeQaProfiles: (query: any) => query }));
vi.mock('@/lib/enrollment/approve', () => ({ approveApplication: state.approve }));
vi.mock('@/lib/admin/audit-log', () => ({ logAdminAudit: async () => {}, AdminAction: { APPLICATION_APPROVED: 'application_approved' } }));
vi.mock('@/lib/audit/withApiAudit', () => ({ withApiAudit: (_route: string, handler: unknown) => handler }));
vi.mock('@/lib/email/sendgrid', () => ({ sendEmail: state.send }));
vi.mock('@/lib/notifications/teams', () => ({ sendTeamsMessage: state.teams }));
vi.mock('@/lib/enrollment/qa-notification-safety', () => ({ shouldSuppressIsolatedQaApprovalNotifications: () => false }));
vi.mock('@/lib/utils/site-urls', () => ({ siteUrls: {
  app: 'https://app.elevateforhumanity.org', site: 'https://www.elevateforhumanity.org',
  login: 'https://app.elevateforhumanity.org/login', dashboard: 'https://app.elevateforhumanity.org/lms/dashboard',
} }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({
  auth: { admin: { generateLink: state.generate } },
  from(table: string) {
    const filters: any[] = [];
    state.queries.push({ table, filters });
    let updating = false;
    let queryLimit = Infinity;
    const query: any = {
      select() { return query; },
      eq(...args: any[]) { filters.push(['eq', ...args]); return query; },
      in(...args: any[]) { filters.push(['in', ...args]); return query; },
      not(...args: any[]) { filters.push(['not', ...args]); return query; },
      gt(...args: any[]) { filters.push(['gt', ...args]); return query; },
      is(...args: any[]) { filters.push(['is', ...args]); return query; },
      order() { return query; }, limit(value: number) { queryLimit = value; return query; },
      update(value: unknown) { updating = true; state.writes.push({ table, value }); return query; },
      async maybeSingle() { return table === 'applications'
        ? { data: state.application, error: null }
        : { data: state.invalidUsers.includes(filters.find(filter => filter[0] === 'eq' && filter[1] === 'user_id')?.[2]) ? null : state.enrollment, error: state.enrollmentError }; },
      then(resolve: any, reject: any) {
        const cursor = filters.find(filter => filter[0] === 'gt' && filter[1] === 'id')?.[2];
        const data = updating ? [] : state.applications.filter(app => !cursor || app.id > cursor).slice(0, queryLimit);
        return Promise.resolve({ data, error: updating ? state.stampError : null }).then(resolve, reject);
      },
    };
    return query;
  },
}) }));

import { POST as resend } from '@/apps/admin/app/api/admin/applications/[id]/resend-onboarding/route';
import { POST as bulk } from '@/apps/admin/app/api/admin/applications/bulk-send-onboarding/route';
import { POST as approve } from '@/apps/admin/app/api/admin/applications/[id]/approve/route';

beforeEach(() => {
  vi.clearAllMocks();
  state.application = {
    id: 'application', email: 'learner@example.test', first_name: 'Test', last_name: 'Learner',
    status: 'approved', user_id: 'learner', program_id: 'bookkeeping-program', program_slug: 'bookkeeping',
  };
  state.applications = [state.application];
  state.enrollment = { id: 'enrollment' };
  state.enrollmentError = null;
  state.stampError = null; state.invalidUsers = [];
  state.writes = []; state.queries = [];
  state.send.mockResolvedValue({ success: true });
  state.teams.mockResolvedValue(undefined);
  state.generate.mockResolvedValue({ data: { properties: { hashed_token: 'fixture-setup-token' } }, error: null });
  state.approve.mockResolvedValue({ success: true, userId: 'learner', enrollmentId: 'enrollment', passwordSetupLink: null });
});

const request = () => new NextRequest('https://admin.elevateforhumanity.org/api/admin/applications/application/resend-onboarding', { method: 'POST' });
const params = () => ({ params: Promise.resolve({ id: 'application' }) });

describe('automatic onboarding after application approval', () => {
  const approveRequest = () => new NextRequest('https://admin.elevateforhumanity.org/api/admin/applications/123e4567-e89b-12d3-a456-426614174000/approve', { method: 'POST', body: '{}' });
  const approveParams = () => ({ params: Promise.resolve({ id: '123e4567-e89b-12d3-a456-426614174000' }) });

  it('sends account access after enrollment succeeds and stamps accepted delivery', async () => {
    const response = await approve(approveRequest(), approveParams());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ enrollment_id: 'enrollment', onboarding_email_sent: true });
    expect(state.send.mock.calls[0][0].html).toContain('https://app.elevateforhumanity.org/login');
    expect(state.writes.filter(write => write.table === 'applications')).toEqual([
      { table: 'applications', value: { onboarding_sent_at: expect.any(String) } },
    ]);
  });

  it.each(['rejected', 'throws'])('surfaces %s delivery without undoing enrollment or falsely stamping mail', async failure => {
    if (failure === 'throws') state.send.mockRejectedValue(new Error('fixture provider unavailable'));
    else state.send.mockResolvedValue({ success: false, error: 'fixture provider rejection' });
    const response = await approve(approveRequest(), approveParams());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ enrollment_id: 'enrollment', onboarding_email_sent: false });
    expect(state.writes.filter(write => write.table === 'applications')).toHaveLength(0);
  });

  it('does not announce enrollment when approval failed', async () => {
    state.approve.mockResolvedValue({ success: false, error: 'Enrollment not completed' });
    expect((await approve(approveRequest(), approveParams())).status).toBe(400);
    expect(state.send).not.toHaveBeenCalled();
    expect(state.writes).toHaveLength(0);
  });
});

describe('single onboarding resend', () => {
  it.each(['pending_admin_review', 'submitted', 'funding_review'])('does not announce full enrollment for status %s', async status => {
    state.application.status = status;
    const response = await resend(request(), params());
    expect(response.status).toBe(409);
    expect(state.generate).not.toHaveBeenCalled();
    expect(state.send).not.toHaveBeenCalled();
    expect(state.writes).toHaveLength(0);
  });
  it('requires the account and matching enrolled program', async () => {
    state.enrollment = null;
    const response = await resend(request(), params());
    expect(response.status).toBe(409);
    const query = state.queries.find(query => query.table === 'program_enrollments');
    expect(query.filters).toContainEqual(['eq', 'user_id', 'learner']);
    expect(query.filters).toContainEqual(['eq', 'program_id', 'bookkeeping-program']);
    expect(query.filters).toContainEqual(['in', 'enrollment_state', ['active', 'enrolled']]);
    for (const field of ['revoked_at', 'cancelled_at', 'suspended_at', 'refunded_at']) {
      expect(query.filters).toContainEqual(['is', field, null]);
    }
    expect(state.send).not.toHaveBeenCalled();
  });
  it('fails closed when enrollment verification cannot complete', async () => {
    state.enrollmentError = { message: 'fixture outage' };
    expect((await resend(request(), params())).status).toBe(503);
    expect(state.send).not.toHaveBeenCalled();
  });
  it('does not stamp onboarding sent when the provider rejects the email', async () => {
    state.send.mockResolvedValue({ success: false, error: 'fixture provider failure' });
    expect((await resend(request(), params())).status).toBe(502);
    expect(state.writes).toHaveLength(0);
  });
  it('sends secure setup plus permanent portal links and records confirmed provider acceptance', async () => {
    expect((await resend(request(), params())).status).toBe(200);
    const html = state.send.mock.calls[0][0].html;
    expect(html).toContain('/api/auth/recovery-callback?token_hash=fixture-setup-token');
    expect(html).toContain('https://app.elevateforhumanity.org/lms/dashboard');
    expect(html).not.toContain('/auth/callback?redirect=');
    expect(state.writes).toEqual([{ table: 'applications', value: { onboarding_sent_at: expect.any(String) } }]);
  });
  it('reports provider acceptance separately when recording it fails, so an operator does not blindly resend', async () => {
    state.stampError = { message: 'fixture storage unavailable' };
    const response = await resend(request(), params());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ email_sent: true });
    expect(state.send).toHaveBeenCalledTimes(1);
  });
});

describe('bulk missing onboarding emails', () => {
  it('selects provisioned approved applications and skips any pending row returned by storage', async () => {
    state.application.status = 'pending_admin_review';
    const response = await bulk(request());
    const body = await response.json();
    expect(body).toMatchObject({ sent: 0, failed: 0, skipped: 1 });
    expect(state.queries[0].filters).toContainEqual(['not', 'user_id', 'is', null]);
    expect(state.queries[0].filters).toContainEqual(['in', 'status', ['approved', 'enrolled']]);
    expect(state.send).not.toHaveBeenCalled();
  });
  it('does not count or stamp an email that was not accepted', async () => {
    state.send.mockResolvedValue({ success: false });
    const body = await (await bulk(request())).json();
    expect(body).toMatchObject({ sent: 0, failed: 1 });
    expect(state.writes).toHaveLength(0);
  });
  it('includes password setup for a fully enrolled account missing onboarding email', async () => {
    const body = await (await bulk(request())).json();
    expect(body).toMatchObject({ sent: 1, failed: 0 });
    expect(state.send.mock.calls[0][0].html).toContain('/api/auth/recovery-callback?token_hash=fixture-setup-token');
    expect(state.writes).toHaveLength(1);
  });
  it('advances past an entire skipped page to reach later enrolled students', async () => {
    state.applications = Array.from({ length: 26 }, (_, index) => ({
      ...state.application, id: `00000000-0000-0000-0000-${String(index + 1).padStart(12, '0')}`, user_id: `learner-${index}`,
    }));
    state.invalidUsers = state.applications.slice(0, 25).map(app => app.user_id);
    const body = await (await bulk(request())).json();
    expect(body).toMatchObject({ sent: 1, skipped: 25, scanned: 26, next_cursor: null });
    expect(state.send).toHaveBeenCalledTimes(1);
    expect(state.queries.some(query => query.filters.some((filter: any[]) => filter[0] === 'gt'))).toBe(true);
  });
  it('returns a stable continuation when the scan bound is reached', async () => {
    state.applications = Array.from({ length: 251 }, (_, index) => ({
      ...state.application, id: `00000000-0000-0000-0000-${String(index + 1).padStart(12, '0')}`, user_id: `learner-${index}`,
    }));
    state.invalidUsers = state.applications.slice(0, 250).map(app => app.user_id);
    const first = await (await bulk(request())).json();
    expect(first).toMatchObject({ sent: 0, skipped: 250, next_cursor: state.applications[249].id });
    const continued = new NextRequest(request().url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cursor: first.next_cursor }) });
    const second = await (await bulk(continued)).json();
    expect(second).toMatchObject({ sent: 1, scanned: 1, next_cursor: null });
  });
});
