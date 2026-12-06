import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import Page from '@/apps/admin/app/staff-portal/admissions/page';

const fixture = vi.hoisted(() => ({
  tenant: 'tenant-A', owner: 'coordinator', enrollmentTenant: 'tenant-A',
  applicant: 'learner-A', enrollmentUser: 'learner-A', auth: vi.fn(), client: vi.fn(), crm: vi.fn(), rlsVisible: true, second: false, revokedAt: null as string | null, applicationRevokedAt: null as string | null, cancelledAt: null as string | null, lifecycle: 'enrolled',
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
const secondId = 'eaf7c151-888b-4d73-a31c-472e94210095';
const enrollmentId = 'eaf7c151-888b-4d73-a31c-472e94210104';
const page = async (id?: string, enrollment?: string) => renderToStaticMarkup(await Page({
  searchParams: Promise.resolve(id ? { application: id, enrollment } : {}),
}));

beforeEach(() => {
  Object.assign(fixture, { tenant: 'tenant-A', owner: 'coordinator', enrollmentTenant: 'tenant-A', enrollmentUser: 'learner-A', rlsVisible: true, second: false, revokedAt: null, applicationRevokedAt: null, cancelledAt: null, lifecycle: 'enrolled' });
  fixture.auth.mockResolvedValue({ user: { id: 'coordinator' }, profile: { role: 'staff', tenant_id: 'tenant-A' }, effectiveRoles: ['staff'] });
  fixture.crm.mockResolvedValue({ from(table: string) {
    expect(table).toBe('crm_leads'); // Service credential is restricted to this scoped relationship.
    const where = new Map<string, unknown>();
    const query = {
      select: () => query, eq(key: string, value: unknown) { where.set(key, value); return query; },
      async maybeSingle() {
        const included = where.get('owner_user_id') === fixture.owner && where.get('application_id') === selected;
        return { error: null, data: included ? { enrollment_id: enrollmentId,
          profile_id: fixture.applicant, stage: 'converted', status: 'won' } : null };
      },
    };
    return query;
  } });
  fixture.client.mockResolvedValue({ from(table: string) {
    expect(['applications', 'program_enrollments']).toContain(table); // Session has no raw CRM grant.
    const where = new Map<string, unknown>();
    const query = {
      select: () => query, eq(key: string, value: unknown) { where.set(key, value); return query; },
      order: () => query, range: () => query,
      async returns() {
        expect(table).toBe('applications');
        const assigned = where.get('advisor_assigned') === fixture.owner && where.get('program.tenant_id') === fixture.tenant;
        const applications = [{ id: selected, full_name: 'QA Applicant', status: 'approved',
          user_id: fixture.applicant, enrollment_id: enrollmentId, program_id: 'program', revoked_at: fixture.applicationRevokedAt,
          program: { title: 'Bookkeeping', tenant_id: fixture.tenant } }];
        if (fixture.second) applications.push({ ...applications[0], id: secondId, program: { title: 'Second program', tenant_id: fixture.tenant } });
        return { error: null, data: assigned && fixture.rlsVisible
          ? applications.filter(app => !where.has('id') || where.get('id') === app.id) : [] };
      },
      async maybeSingle() {
        expect(table).toBe('program_enrollments');
        expect(where.get('id')).toBe(enrollmentId);
        expect(where.get('program_id')).toBe('program');
        const matches = where.get('tenant_id') === fixture.enrollmentTenant;
        return { error: null, data: matches ? { id: enrollmentId, status: 'active', revoked_at: fixture.revokedAt, cancelled_at: fixture.cancelledAt, enrollment_state: fixture.lifecycle, user_id: fixture.enrollmentUser, student_id: fixture.enrollmentUser } : null };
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

it('shows another assigned application without borrowing an existing conversion', async () => {
  fixture.second = true;
  expect(await page()).toContain('Second program');
  const html = await page(secondId);
  expect(html).toContain('Second program');
  expect(html).toContain('No linked admissions lead');
  expect(html).not.toContain('converted');
  await expect(page(secondId, enrollmentId)).rejects.toThrow();
  expect(await page(selected)).toContain('converted · won');
});
it.each(['revokedAt', 'applicationRevokedAt', 'cancelledAt', 'lifecycle'] as const)(
  'removes the enrollment link when authoritative lifecycle disqualifies it (%s)', async key => {
    fixture[key] = key === 'lifecycle' ? 'refunded' : '2026-12-06T10:00:00Z';
    expect(await page(selected)).toContain('No verified enrollment available');
    await expect(page(selected, enrollmentId)).rejects.toThrow();
  },
);
