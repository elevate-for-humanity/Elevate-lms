// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import ReviewQueuePage from '@/apps/admin/app/applications/queue/page';
import { POST } from '@/apps/admin/app/api/admin/applications/route';
import { listApplications } from '@/lib/db/courses';
import {
  APPLICATION_REVIEW_URL,
  APPLICATION_REVIEW_STATUSES,
  applicationProgramFilter,
  applicationSearchFilter,
} from '@/lib/admin/application-filters';

const { admin, authorize } = vi.hoisted(() => ({ admin: vi.fn(), authorize: vi.fn() }));
vi.mock('@/lib/auth/require-role', () => ({ requireRole: authorize }));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url); } }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: admin }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: () => ({
      select() { return this; },
      eq() { return this; },
      maybeSingle: async () => ({ data: { role: 'staff' } }),
    }),
  }),
}));
vi.mock('@/lib/auth/resolve-session', () => ({ getVerifiedUser: async () => ({ user: { id: 'staff' } }) }));
vi.mock('@/lib/audit-context', () => ({ setAuditContext: async () => {} }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/audit/withApiAudit', () => ({
  withApiAudit: (_path: string, handler: unknown) => handler,
}));

describe('Supabase application filters', () => {
  it('rejects a reserved address before the staff create endpoint can insert it', async () => {
    const request = new Request('https://admin.example.org/api/admin/applications', {
      method: 'POST',
      body: JSON.stringify({
        full_name: 'Synthetic Applicant',
        email: 'participant@QA.INVALID',
        program_id: 'ae32ed3b-ab4d-4d73-9bb3-25bf1d9d8548',
      }),
    });
    expect((await POST(request)).status).toBe(400);
  });

  it('uses the operational exclusions on staff API reads alongside status and program filters', async () => {
    const query = {
      select() { return this; },
      order() { return this; },
      or: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      data: [],
    };
    admin.mockResolvedValue({ from: () => query });
    await listApplications({ status: 'submitted', programId: 'hvac' });
    expect(query.or).toHaveBeenCalledWith(expect.stringContaining('email.not.ilike.%@qa.invalid'));
    expect(query.or).toHaveBeenCalledWith(expect.stringContaining('full_name.is.null'));
    expect(query.eq).toHaveBeenCalledWith('status', 'submitted');
    expect(query.eq).toHaveBeenCalledWith('program_id', 'hvac');
  });

  it.each([
    ['pending', APPLICATION_REVIEW_URL],
    ['submitted', '/applications?status=submitted'],
    ['all&include_test=1', '/applications?status=all%26include_test%3D1'],
  ])('uses the protected application list for legacy queue status %s', async (status, target) => {
    await expect(ReviewQueuePage({ searchParams: Promise.resolve({ status }) })).rejects.toThrow(target);
    expect(authorize).toHaveBeenCalledWith(['admin', 'super_admin', 'staff']);
  });
  it('includes both admin and staff review states in the shared review queue', () => {
    expect(APPLICATION_REVIEW_STATUSES).toContain('under_review');
    expect(APPLICATION_REVIEW_STATUSES).toContain('pending_admin_review');
    expect(APPLICATION_REVIEW_STATUSES).not.toContain('enrolled');
  });
  it('filters a catalog program by canonical slug and saved legacy title', () => {
    expect(
      applicationProgramFilter({ slug: 'barber-apprenticeship', title: 'Barber Apprenticeship' }),
    ).toBe(
      'program_slug.eq."barber-apprenticeship",program_interest.eq."barber-apprenticeship",program_interest.eq."Barber Apprenticeship"',
    );
  });
  it('preserves the previously supported CDL legacy intake alias', () => {
    expect(applicationProgramFilter({ slug: 'cdl-training', title: 'CDL Training' })).toContain(
      'program_interest.ilike.%cdl%',
    );
  });
  it('quotes comma, parentheses, and quotes instead of letting names alter the filter expression', () => {
    expect(applicationSearchFilter('Smith, "Junior" (II)')).toContain(
      'first_name.ilike."%Smith, \\"Junior\\" (II)%"',
    );
    expect(applicationProgramFilter({ slug: 'business', title: 'Business, "Start-Up"' })).toContain(
      'program_interest.eq."Business, \\"Start-Up\\""',
    );
  });
});
