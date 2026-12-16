import { describe, expect, it } from 'vitest';
import { getAuthorizedLanding, getSafeRedirect } from '@/lib/auth/admin-landing';

// Regression coverage for the release-49066026950 admin responsive failure:
// staff signed in to /dashboard, which admitted the role and then redirected
// to /staff-portal; the late redirect interrupted direct navigation to
// /staff-portal/dashboard on iphone-webkit. Roles that /dashboard bounces
// must land on their portal directly.
describe('getAuthorizedLanding', () => {
  it('lands super_admin on the dashboard', () => {
    expect(getAuthorizedLanding({ role: 'super_admin' })).toBe('/dashboard');
  });

  it('lands admin on the dashboard', () => {
    expect(getAuthorizedLanding({ role: 'admin' })).toBe('/dashboard');
  });

  it('lands staff directly on the staff portal instead of bouncing through /dashboard', () => {
    expect(getAuthorizedLanding({ role: 'staff' })).toBe('/staff-portal');
  });

  it('lands org_admin directly on the staff portal', () => {
    expect(getAuthorizedLanding({ role: 'org_admin' })).toBe('/staff-portal');
  });

  it('lands advisor directly on the staff portal', () => {
    expect(getAuthorizedLanding({ role: 'advisor' })).toBe('/staff-portal');
  });

  it('keeps a user holding both staff and admin on the dashboard', () => {
    expect(getAuthorizedLanding({ role: 'staff', effectiveRoles: ['admin'] })).toBe('/dashboard');
  });

  it('keeps a user holding both staff and super_admin on the dashboard', () => {
    expect(getAuthorizedLanding({ role: 'super_admin', effectiveRoles: ['staff'] })).toBe('/dashboard');
  });

  it('lands a single-role instructor on the instructor dashboard', () => {
    expect(getAuthorizedLanding({ role: 'instructor' })).toBe('/instructor/dashboard');
  });

  it('lands an instructor who also holds staff on the staff portal', () => {
    expect(getAuthorizedLanding({ role: 'instructor', effectiveRoles: ['staff'] })).toBe('/staff-portal');
  });

  it('honors a requested redirect before role routing', () => {
    expect(getAuthorizedLanding({ role: 'staff' }, '/staff-portal/tasks')).toBe('/staff-portal/tasks');
  });

  it('never lands an admin in the student portal via a requested redirect', () => {
    expect(getAuthorizedLanding({ role: 'admin' }, '/lms/dashboard')).toBe('/dashboard');
    expect(getAuthorizedLanding({ role: 'admin' }, '/learner/dashboard')).toBe('/dashboard');
    expect(getAuthorizedLanding({ role: 'super_admin' }, 'https://lms.elevateforhumanity.org/dashboard')).toBe('/dashboard');
    expect(getSafeRedirect('/student/dashboard')).toBe('/dashboard');
    expect(getSafeRedirect('/apprentice')).toBe('/dashboard');
  });

  it('normalizes role casing and whitespace from the login response', () => {
    expect(getAuthorizedLanding({ role: ' Staff ' })).toBe('/staff-portal');
  });
});
