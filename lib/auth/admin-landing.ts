import { validateRedirect } from '@/lib/auth/validate-redirect';

export function getSafeRedirect(raw: string | null | undefined): string {
  return validateRedirect(raw, '/dashboard');
}

export type AdminLoginLandingResponse = {
  role?: string;
  effectiveRoles?: string[];
};

/**
 * Decide where an authenticated admin-portal user lands after sign-in.
 *
 * The landing must be the first page the user's roles can actually stay on.
 * /dashboard admits staff, org_admin and advisor through its role check but
 * then redirects everyone without Dev Studio access (super_admin/admin) to
 * /staff-portal. With App Router streaming, the admin shell can satisfy a
 * sign-in completion check while that redirect is still in flight, so the
 * late navigation raced the user's own navigation — on the slowest engine
 * it interrupted a direct goto to /staff-portal/dashboard (release
 * 49066026950, admin responsive certification, Staff on iphone-webkit).
 * Landing those roles on /staff-portal directly removes the bounce, the
 * same reason single-role instructors land on /instructor/dashboard.
 */
export function getAuthorizedLanding(
  response: AdminLoginLandingResponse,
  requestedRedirect?: string,
): string {
  if (requestedRedirect) return getSafeRedirect(requestedRedirect);

  const roles = new Set(
    [response.role, ...(response.effectiveRoles ?? [])]
      .filter((role): role is string => typeof role === 'string')
      .map((role) => role.trim().toLowerCase()),
  );

  // Instructors authenticate through the Admin service but do not have access
  // to the Admin dashboard. Send single-role instructors directly to their
  // authorized portal so middleware never has to bounce them through
  // /unauthorized (a redirect chain mobile PWA workers reject).
  const administrativeRoles = ['super_admin', 'admin', 'org_admin', 'advisor', 'staff', 'test_admin'];
  const hasAdministrativeRole = administrativeRoles.some((role) => roles.has(role));
  if (roles.has('instructor') && !hasAdministrativeRole) return '/instructor/dashboard';

  // /dashboard redirects every admitted role without Dev Studio access to
  // the staff portal; send those roles there directly instead of bouncing.
  const canAccessDevStudio = roles.has('super_admin') || roles.has('admin');
  if (!canAccessDevStudio && (roles.has('staff') || roles.has('org_admin') || roles.has('advisor'))) {
    return '/staff-portal';
  }

  return '/dashboard';
}
