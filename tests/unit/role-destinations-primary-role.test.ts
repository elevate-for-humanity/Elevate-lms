import { describe, expect, it } from 'vitest';
import {
  getRoleDestinationUrl,
  getRolePortalKey,
  resolveRoleRoute,
} from '@/lib/auth/role-destinations';
import { resolveRoleCompatiblePostLoginUrl } from '@/lib/auth/post-login-redirect';
import { PORTAL_MAP } from '@/lib/routing/portal-map';

const programHolderUrl = `${PORTAL_MAP.programholder.host}${PORTAL_MAP.programholder.defaultPath}`;
const instructorUrl = `${PORTAL_MAP.instructor.host}${PORTAL_MAP.instructor.defaultPath}`;
const adminUrl = `${PORTAL_MAP.admin.host}${PORTAL_MAP.admin.defaultPath}`;

describe('primary profile role owns the home portal', () => {
  it('routes a program holder with a secondary instructor grant to the program-holder portal', () => {
    // Regression: an instructor row in user_roles used to hijack holders to
    // the Admin-host instructor portal because ROLE_ROUTE_PRIORITY was
    // scanned before the primary profile role.
    expect(resolveRoleRoute('program_holder', ['program_holder', 'instructor']).portalKey).toBe('programholder');
    expect(getRolePortalKey('program_holder', ['program_holder', 'instructor'])).toBe('programholder');
    expect(getRoleDestinationUrl('program_holder', ['program_holder', 'instructor'])).toBe(programHolderUrl);
    expect(getRoleDestinationUrl('program_holder', ['instructor', 'program_holder'])).toBe(programHolderUrl);
    expect(getRoleDestinationUrl('program_holder', ['program_holder', 'instructor'])).not.toBe(instructorUrl);
    expect(resolveRoleCompatiblePostLoginUrl(null, 'program_holder', ['program_holder', 'instructor'])).toBe(programHolderUrl);
  });

  it('routes an instructor-primary user to the instructor portal', () => {
    expect(resolveRoleRoute('instructor', ['instructor']).portalKey).toBe('instructor');
    expect(getRoleDestinationUrl('instructor', ['instructor'])).toBe(instructorUrl);
    expect(getRoleDestinationUrl('instructor')).toBe(instructorUrl);
  });

  it('routes an admin-primary user with a secondary student grant to the admin portal', () => {
    expect(resolveRoleRoute('admin', ['admin', 'student']).portalKey).toBe('admin');
    expect(getRoleDestinationUrl('admin', ['admin', 'student'])).toBe(adminUrl);
  });

  it('routes a program holder with no secondary grants to the program-holder portal', () => {
    expect(getRoleDestinationUrl('program_holder', ['program_holder'])).toBe(programHolderUrl);
    expect(getRoleDestinationUrl('program_holder')).toBe(programHolderUrl);
  });

  it('keeps admin-primary destinations for super_admin and staff with mixed grants', () => {
    expect(getRoleDestinationUrl('super_admin', ['super_admin', 'instructor'])).toBe(adminUrl);
    expect(getRoleDestinationUrl('staff', ['staff', 'instructor'])).toBe(
      `${PORTAL_MAP.staff.host}${PORTAL_MAP.staff.defaultPath}`,
    );
  });

  it('falls back to the priority list only when the primary role has no destination', () => {
    expect(getRoleDestinationUrl(null, ['instructor'])).toBe(instructorUrl);
    expect(getRoleDestinationUrl('partner_admin', ['partner_admin', 'instructor'])).toBe(instructorUrl);
    expect(getRoleDestinationUrl(undefined, ['student'])).toBe(getRoleDestinationUrl('student'));
    expect(getRoleDestinationUrl(null)).toBe(getRoleDestinationUrl('student'));
  });
});
