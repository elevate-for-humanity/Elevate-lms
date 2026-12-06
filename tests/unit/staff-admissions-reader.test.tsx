import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import Page from '@/apps/admin/app/staff-portal/admissions/page';

const fixture = vi.hoisted(() => ({
  tenant: 'tenant-A', owner: 'coordinator', enrollmentTenant: 'tenant-A',
  applicant: 'learner-A', enrollmentUser: 'learner-A', auth: vi.fn(), client: vi.fn(), crm: vi.fn(), rlsVisible: true,
}));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: fixture.crm }));
vi.mock('@/lib/auth/require-role', () => ({ requireRole: fixture.auth }));
vi.mock('@/lib/admin/authorized-data-client', () => ({
  assertAdminDataAvailable: (results: {error?: unknown}[]) => {
    if (results.some(result => result.error)) throw Error('Admissions lookup unavailable');
  },
  getAuthorizedAdminDataClient: fixture.client,
}));
const selected = 'eaf7c151-888b-4d73-a31c-472e94210093';
const enrollmentId = 'eaf7c151-888b-4d73-a31c-472e94210104';
const page = async (id?: string, enrollment?: string) => renderToStaticMarkup(await Page({
  searchParams: Promise.resolve(id ? { application: id, enrollment } : {}),
}));

beforeEach(() => {
  Object.assign(fixture, { tenant: 'tenant-A', owner: 'coordinator', enrollmentTenant: 'tenant-A', enrollmentUser: 'learner-A', rlsVisible: true });
  fixture.auth.mockResolvedValue({ user: { id: 'coordinator' }, profile: { role: 'staff', tenant_id: 'tenant-A' }, effectiveRoles: ['staff'] });
  fixture.crm.mockResolvedValue({ from(table: string) {
    expect(table).toBe('crm_leads'); // Service credential is restricted to this scoped relationship.
    const where = new Map<string, unknown>();
    const query = {
      select: () => query, eq(key: string, value: unknown) { where.set(key, value); return query; },
      order: () => query,
      async range() {
        const included = where.get('owner_user_id') === fixture.owner &&
          where.get('application.program.tenant_id') === fixture.tenant &&
          (!where.has('application_id') || where.get('application_id') === selected);
        return { error: null, data: included ? [{ id: 'lead', application_id: selected, enrollment_id: enrollmentId,
          profile_id: fixture.applicant, stage: 'converted', status: 'won' }] : [] };
      },
    };
    return query;
  } });
  fixture.client.mockResolvedValue({ from(table: string) {
    expect(['applications', 'program_enrollments']).toContain(table); // Session has no raw CRM grant.
    const where = new Map<string, unknown>();
    const query = {
      select: () => query, eq(key: string, value: unknown) { where.set(key, value); return query; },
      in(key: string, ids: string[]) { where.set(key, ids); return query; },
      async returns() {
        expect(table).toBe('applications');
        expect(where.get('id')).toEqual([selected]);
        expect(where.get('program.tenant_id')).toBe('tenant-A');
        return { error: null, data: fixture.rlsVisible ? [{ id: selected, full_name: 'QA Applicant',
          status: 'approved', user_id: fixture.applicant, enrollment_id: enrollmentId, program_id: 'program',
          program: { title: 'Bookkeeping', tenant_id: fixture.tenant } }] : [] };
      },
      async maybeSingle() {
        expect(table).toBe('program_enrollments');
        expect(where.get('id')).toBe(enrollmentId);
        expect(where.get('program_id')).toBe('program');
        const matches = where.get('tenant_id') === fixture.enrollmentTenant;
        return { error: null, data: matches ? { id: enrollmentId, status: 'active', user_id: fixture.enrollmentUser, student_id: fixture.enrollmentUser } : null };
      },
    };
    return query;
  } });
});

it('takes an authenticated staff member from their roster to their scoped enrollment outcome', async () => {
  expect(await page()).toContain('/staff-portal/admissions?application=' + selected);
  expect(fixture.auth).toHaveBeenCalledWith(['staff']);
  const html = await page(selected);
  expect(html).toContain('Admissions CRM: converted · won');
  expect(html).toContain('Linked enrollment: active');
  expect(html).toContain('Open linked enrollment');
  expect(html).not.toContain('/enrollments/');
  expect(await page(selected, enrollmentId)).toContain('Enrollment status: active');
  await expect(page(selected, selected)).rejects.toThrow();
});
it.each(['tenant','owner'] as const)('denies an unassigned or cross-tenant application at the route (%s)', async key => {
  fixture[key] = 'other';
  expect(await page()).not.toContain('QA Applicant');
  await expect(page(selected)).rejects.toThrow();
});
it.each(['enrollmentTenant','enrollmentUser'] as const)('hides a mismatched linked enrollment (%s)', async key => {
  fixture[key] = 'other';
  expect(await page(selected)).toContain('No verified enrollment available');
});

it('withholds every CRM outcome when application session policies deny the staff member', async () => {
  fixture.rlsVisible = false;
  expect(await page()).not.toContain('QA Applicant');
  await expect(page(selected)).rejects.toThrow();
});
