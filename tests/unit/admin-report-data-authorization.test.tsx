import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthResult } from '@/lib/auth/require-role';

const state = vi.hoisted(() => ({
  requireRole: vi.fn(),
  requireAdminClient: vi.fn(),
  createClient: vi.fn(),
  redirect: vi.fn(),
  failed: '',
  globalReads: [] as string[],
  sessionReads: [] as string[],
}));
vi.mock('@/lib/auth/require-role', () => ({ requireRole: state.requireRole }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: state.requireAdminClient }));
vi.mock('@/lib/supabase/server', () => ({ createClient: state.createClient }));
vi.mock('next/navigation', () => ({ redirect: state.redirect }));
vi.mock('@/apps/admin/app/reports/enrollment/ExportButton', () => ({ default: () => null }));

import EnrollmentReportPage from '@/apps/admin/app/reports/enrollment/page';
import { createLeadAction } from '@/apps/admin/app/crm/leads/new/actions';

const authenticated = (role: AuthResult['effectiveRoles'][number]): AuthResult => ({
  user: { id: 'real-session-user' },
  profile: { id: 'real-session-user', role },
  effectiveRoles: [role],
});
function database(reads: string[]) {
  return { from(table: string) {
    reads.push(table);
    const query = { select: () => query, insert: () => query, order: () => query, limit: () => query,
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], count: 0, error: state.failed === table ? { code: '42501' } : null }).then(resolve),
    };
    return query;
  } };
}
beforeEach(() => {
  vi.clearAllMocks();
  state.failed = '';
  state.globalReads.length = 0;
  state.sessionReads.length = 0;
  state.requireRole.mockResolvedValue(authenticated('admin'));
  state.requireAdminClient.mockResolvedValue(database(state.globalReads));
  state.createClient.mockResolvedValue(database(state.sessionReads));
});

describe('reports read the correct operational scope', () => {
  it('loads an administrator report through the server client after authorization', async () => {
    await EnrollmentReportPage();
    expect(state.requireRole).toHaveBeenCalledWith(['admin', 'staff']);
    expect(state.globalReads).toEqual(['program_enrollments', 'program_enrollments', 'courses']);
    expect(state.sessionReads).toEqual([]);
  });
  it('keeps staff on the session client rather than widening their record access', async () => {
    state.requireRole.mockResolvedValue(authenticated('staff'));
    await EnrollmentReportPage();
    expect(state.requireAdminClient).not.toHaveBeenCalled();
    expect(state.sessionReads).toContain('program_enrollments');
  });
  it('does not query any report data when authorization rejects the request', async () => {
    state.requireRole.mockRejectedValue(new Error('not authorized'));
    await expect(EnrollmentReportPage()).rejects.toThrow('not authorized');
    expect(state.requireAdminClient).not.toHaveBeenCalled();
    expect(state.createClient).not.toHaveBeenCalled();
  });
  it('does not certify permission-denied enrollment data as an empty report', async () => {
    state.failed = 'program_enrollments';
    await expect(EnrollmentReportPage()).rejects.toThrow('Reports data is unavailable');
  });
});

describe('lead creation has request-time authorization and truthful persistence', () => {
  const form = () => { const data = new FormData(); data.set('first_name', 'Test'); data.set('last_name', 'Applicant'); data.set('email', 'test@example.invalid'); return data; };
  it('does not insert a lead for a rejected caller', async () => {
    state.requireRole.mockRejectedValue(new Error('not authorized'));
    await expect(createLeadAction(form())).rejects.toThrow('not authorized');
    expect(state.globalReads).toEqual([]);
  });
  it('does not redirect as successful after a failed lead insert', async () => {
    state.failed = 'leads';
    await expect(createLeadAction(form())).rejects.toThrow('lead could not be saved');
    expect(state.redirect).not.toHaveBeenCalled();
  });
  it('uses staff session scope for the insert and redirects only after success', async () => {
    state.requireRole.mockResolvedValue(authenticated('staff'));
    await createLeadAction(form());
    expect(state.requireAdminClient).not.toHaveBeenCalled();
    expect(state.sessionReads).toEqual(['leads']);
    expect(state.redirect).toHaveBeenCalledWith('/crm/leads');
  });
});
