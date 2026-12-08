import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  linkCalls: [] as Array<Record<string, unknown>>,
  linkResult: { applicationId: 'app-1', via: 'user_program_fallback', healed: true, conflict: false } as Record<string, unknown>,
  linkThrows: false,
  records: [] as Array<Record<string, unknown>>,
}));

vi.mock('@/lib/admin/guards', async () => {
  const { hasAnyRole } = await import('@/lib/rbac/role-matrix');
  return {
    apiRequireRoles: async (_req: Request, roles: string[], options: { adminOverride?: boolean }) =>
      hasAnyRole(['student'], roles, options)
        ? { id: 'learner', effectiveRoles: ['student'] }
        : { error: new Response('Forbidden', { status: 403 }) },
  };
});
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: { id: 'learner', email: 'qa@example.invalid', user_metadata: {} } },
      }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { role: 'student', full_name: 'QA Learner' },
            error: null,
          }),
        }),
      }),
    }),
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({ marker: 'admin-db' }),
}));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/enrollments/getUserEnrollments', () => ({
  getUserEnrollments: async () => ({
    error: null,
    enrollments: [
      {
        source_table: 'program_enrollments',
        status: 'active',
        program_slug: 'hvac-technician',
        enrollment_id: 'enrollment-1',
        program_id: 'program-1',
      },
    ],
  }),
}));
vi.mock('@/lib/legal/recordAgreementAcceptance', () => ({
  recordAgreementAcceptance: async (record: Record<string, unknown>) => {
    state.records.push(record);
    return { success: true };
  },
}));
vi.mock('@/lib/enrollment/application-enrollment-link', () => ({
  ensureApplicationEnrollmentLink: async (_db: unknown, args: Record<string, unknown>) => {
    state.linkCalls.push(args);
    if (state.linkThrows) throw new Error('link db offline');
    return state.linkResult;
  },
}));

import { POST } from '@/apps/lms/app/api/onboarding/accept-agreement/route';

const accept = () =>
  POST(
    new NextRequest('http://localhost/api/onboarding/accept-agreement', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ agreement_type: 'handbook', document_version: '1.0' }),
    }),
  );

beforeEach(() => {
  state.linkCalls = [];
  state.records = [];
  state.linkThrows = false;
  state.linkResult = {
    applicationId: 'app-1',
    via: 'user_program_fallback',
    healed: true,
    conflict: false,
  };
});

describe('learner accept-agreement resolves the application enrollment link', () => {
  it('resolves/heals the application link for the primary enrollment before recording', async () => {
    const res = await accept();
    expect(res.status).toBe(200);
    expect(state.linkCalls).toHaveLength(1);
    expect(state.linkCalls[0]).toMatchObject({
      userId: 'learner',
      enrollmentId: 'enrollment-1',
      programId: 'program-1',
    });
    expect(state.records).toHaveLength(1);
  });

  it('still records the signature when no application can be resolved (link must never hard-fail signing)', async () => {
    state.linkResult = { applicationId: null, via: null, healed: false, conflict: false };
    const res = await accept();
    expect(res.status).toBe(200);
    expect(state.records).toHaveLength(1);
  });

  it('still records the signature when link resolution itself throws', async () => {
    state.linkThrows = true;
    const res = await accept();
    expect(res.status).toBe(200);
    expect(state.records).toHaveLength(1);
  });
});
