// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const state = vi.hoisted(() => ({ role: 'staff' }));
vi.mock('@/lib/supabase/middleware', () => ({
  hasSupabaseAuthCookie: () => true,
  createMiddlewareSupabaseClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'staff-user' } }, error: null }) },
    from: (table: string) => ({ select: () => ({ eq: () => table === 'profiles'
      ? { maybeSingle: async () => ({ data: { role: state.role } }) }
      : Promise.resolve({ data: [{ roles: { name: 'student' } }] }) }) }),
  }),
}));
vi.mock('@/lib/api/admin-ip-guard', () => ({ checkAdminIP: () => null }));
vi.mock('@/lib/auth/privileged-mfa', () => ({ PRIVILEGED_MFA_ROLES: ['admin', 'super_admin'], privilegedMfaEnforcementEnabled: () => false }));
import { middleware } from '@/apps/admin/middleware';
beforeEach(() => { state.role = 'staff'; });
describe('staff authorization boundary', () => {
  it.each(['/students', '/applications/review/assigned', '/enrollments/assigned', '/programs', '/hr/payroll', '/settings', '/phone/email/accounts'])('denies staff direct access to %s', async path => {
    const response = await middleware(new NextRequest('https://admin.elevateforhumanity.org' + path));
    expect(response.headers.get('location')).toBe('https://admin.elevateforhumanity.org/unauthorized');
  });
  it('allows admissions staff to reach the scoped admissions reader', async () => {
    const response = await middleware(new NextRequest('https://admin.elevateforhumanity.org/staff-portal/admissions'));
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });
  it('denies privileged Admin APIs for a staff and student account', async () => {
    const response = await middleware(new NextRequest('https://admin.elevateforhumanity.org/api/admin/impersonate'));
    expect(response.status).toBe(403);
  });
  it.each(['/staff-portal/dashboard', '/staff-portal/courses', '/api/staff/my-students', '/dashboard', '/api/auth/session', '/api/auth/signout', '/phone/email', '/api/communications/email'])('retains the authorized staff surface %s', async path => {
    const response = await middleware(new NextRequest('https://admin.elevateforhumanity.org' + path));
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });
  it('denies the Admin inbox API to learner accounts', async () => {
    state.role = 'student';
    const response = await middleware(new NextRequest('https://admin.elevateforhumanity.org/api/communications/email'));
    expect(response.status).toBe(403);
  });
  it('sets staff chrome from the verified role and overwrites a forged role header', async () => {
    const url = 'https://admin.elevateforhumanity.org/phone/email';
    const staff = await middleware(new NextRequest(url));
    expect(staff.headers.get('x-middleware-request-x-elevate-staff-inbox')).toBe('1');
    state.role = 'admin';
    const administrator = await middleware(new NextRequest(url, { headers: { 'x-elevate-staff-inbox': '1' } }));
    expect(administrator.headers.get('x-middleware-request-x-elevate-staff-inbox')).toBeNull();
  });
  it('retains platform administrator access', async () => {
    state.role = 'admin';
    const response = await middleware(new NextRequest('https://admin.elevateforhumanity.org/students'));
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });
});
