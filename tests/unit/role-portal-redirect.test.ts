import { describe, expect, it } from 'vitest';
import { getRoleDestinationUrl, ROLE_ROUTE_CONFIG } from '@/lib/auth/role-destinations';
import { isSharedPostLoginDestination, resolveRoleCompatiblePostLoginUrl } from '@/lib/auth/post-login-redirect';
import { validateRedirect } from '@/lib/auth/validate-redirect';
import { siteUrls } from '@/lib/utils/site-urls';
import { PORTAL_MAP } from '@/lib/routing/portal-map';
import { resolveDashboardUrl } from '@/lib/routing/dashboard-resolver';

describe('all role dashboard destinations', () => {
  it.each(Object.keys(ROLE_ROUTE_CONFIG))('routes %s to its owned portal, never the student dashboard by default', (role) => {
    const route = ROLE_ROUTE_CONFIG[role];
    const portal = PORTAL_MAP[route.portalKey];
    const expected = `${portal.host}${portal.defaultPath}`;
    expect(getRoleDestinationUrl(role)).toBe(expected);
    expect(resolveDashboardUrl(role)).toBe(expected);
    expect(resolveRoleCompatiblePostLoginUrl(portal.defaultPath, role, [role])).toBe(expected);
  });

  it.each([
    ['redirect', 'https://lms.elevateforhumanity.org', '/workbooks/intuit-bookkeeping-guided-practice?mode=practice#section-6'],
    ['next', 'https://app.elevateforhumanity.org', '/workbooks/intuit-bookkeeping-guided-practice#section-2'],
    ['redirect', 'https://lms.elevateforhumanity.org', '/workbooks'],
  ])('keeps a relayed %s from %s on the requested learner workbook', (parameter, origin, path) => {
    const login = new URL('/login', siteUrls.lms);
    login.searchParams.set(parameter, origin + path);
    const requested = login.searchParams.get('next') || login.searchParams.get('redirect');
    const validated = validateRedirect(requested, '');
    expect(validated).toBe(siteUrls.lms + path);
    expect(resolveRoleCompatiblePostLoginUrl(validated, 'student', ['student'])).toBe(siteUrls.lms + path);
  });

  it.each([
    'https://third-party.example/workbooks/intuit-bookkeeping-guided-practice',
    'https://lms.elevateforhumanity.org.example/workbooks',
    'https://lms.elevateforhumanity.org/other',
    'https://lms.elevateforhumanity.org/workbooks-preview',
    'https://lms.elevateforhumanity.org/workbooks/example/settings',
    'https://lms.elevateforhumanity.org:8443/workbooks',
    'https://visitor@lms.elevateforhumanity.org/workbooks',
    'https://visitor@app.elevateforhumanity.org/workbooks',
  ])('keeps other absolute destinations outside the workbook return rule: %s', input => {
    expect(validateRedirect(input, '')).toBe('');
  });

  it('returns a signed-in account to its own PARIS workspace on the LMS', () => {
    const path = '/account/ai-team?view=workspace';
    const target = 'https://lms.elevateforhumanity.org' + path;
    expect(isSharedPostLoginDestination(target)).toBe(true);
    expect(resolveRoleCompatiblePostLoginUrl(path, 'staff')).toBe(target);
    expect(isSharedPostLoginDestination('https://another.example' + path)).toBe(false);
    expect(isSharedPostLoginDestination(target + '&subjectId=other')).toBe(false);
  });

  it('retains role filtering for workbook returns', () => {
    const destination = validateRedirect('https://lms.elevateforhumanity.org/workbooks/intuit-bookkeeping-guided-practice');
    expect(isSharedPostLoginDestination(destination)).toBe(false);
    expect(resolveRoleCompatiblePostLoginUrl(destination, 'staff', ['staff'])).toBe(getRoleDestinationUrl('staff'));
  });

  it('does not allow cross-role dashboard access from a requested return path', () => {
    const student = getRoleDestinationUrl('student');
    const employer = getRoleDestinationUrl('employer');
    const hostShop = getRoleDestinationUrl('host_shop');
    expect(resolveRoleCompatiblePostLoginUrl('/employer/dashboard', 'student', ['student'])).toBe(student);
    expect(resolveRoleCompatiblePostLoginUrl('/lms/dashboard', 'employer', ['employer'])).toBe(employer);
    expect(resolveRoleCompatiblePostLoginUrl('/host-shop/dashboard', 'employer', ['employer'])).toBe(employer);
    expect(resolveRoleCompatiblePostLoginUrl('/employer/dashboard', 'host_shop', ['host_shop'])).toBe(hostShop);
    expect(resolveRoleCompatiblePostLoginUrl('https://evil.example/employer/dashboard', 'employer', ['employer'])).toBe(employer);
  });

  it('preserves explicit employer portal for verified dual-role learner/employer accounts', () => {
    const employer = getRoleDestinationUrl('employer');
    expect(resolveRoleCompatiblePostLoginUrl('/employer/dashboard', 'student', ['student', 'employer'])).toBe(employer);
    expect(resolveRoleCompatiblePostLoginUrl('/employer/jobs', 'student', ['student', 'employer'])).toBe(new URL('/employer/jobs', employer).toString());
    expect(resolveRoleCompatiblePostLoginUrl('/employer/dashboard', 'employer', ['employer', 'student'])).toBe(employer);
    expect(resolveRoleCompatiblePostLoginUrl('/lms/courses', 'employer', ['employer', 'student'])).toBe(new URL('/lms/courses', employer).toString());
  });

  it('keeps verified staff/learner and host shop/program holder separate without granting unrelated roles', () => {
    const staff = getRoleDestinationUrl('staff');
    const learner = getRoleDestinationUrl('student');
    const shop = getRoleDestinationUrl('host_shop');
    expect(resolveRoleCompatiblePostLoginUrl('/lms/courses', 'staff', ['staff', 'student'])).toBe(new URL('/lms/courses', learner).toString());
    expect(resolveRoleCompatiblePostLoginUrl('/employer/dashboard', 'staff', ['staff'])).toBe(staff);
    expect(resolveRoleCompatiblePostLoginUrl('/program-holder/dashboard', 'host_shop', ['host_shop'])).toBe(shop);
    expect(resolveRoleCompatiblePostLoginUrl('/program-holder/dashboard', 'host_shop', ['host_shop', 'program_holder'])).toBe(getRoleDestinationUrl('program_holder'));
  });

  it.each(['provider', 'book-cleaning'])('returns a default student to the exact shared cleaning %s route with its query intact', (path) => {
    const destination = `${siteUrls.site}/sites/2exclusive-platinum-cleaning/${path}?source=network&view=profile`;
    const validated = validateRedirect(destination, '');
    expect(validated).toBe(destination);
    expect(isSharedPostLoginDestination(validated)).toBe(true);
    expect(resolveRoleCompatiblePostLoginUrl(validated, 'student', ['student'])).toBe(destination);
    expect(resolveRoleCompatiblePostLoginUrl(validated, 'employer', ['employer', 'student'])).toBe(destination);
  });

  it.each([
    'https://attacker.invalid/sites/2exclusive-platinum-cleaning/provider',
    'https://www.elevateforhumanity.org.attacker.invalid/sites/2exclusive-platinum-cleaning/provider',
    'https://admin.elevateforhumanity.org/sites/2exclusive-platinum-cleaning/provider',
    `${siteUrls.site}/sites/another-cleaning-business/provider`,
    `${siteUrls.site}/sites/2exclusive-platinum-cleaning/provider/admin`,
    `${siteUrls.site}/sites/2exclusive-platinum-cleaning/provider-extra`,
    `${siteUrls.site}/sites/2exclusive-platinum-cleaning/provider/../admin`,
    `${siteUrls.site}/sites/2exclusive-platinum-cleaning/provider%2Fadmin`,
    `${siteUrls.site}/sites/2exclusive-platinum-cleaning/book-cleaning/pay`,
    `${siteUrls.site}/provider/dashboard`,
    `${siteUrls.site}/employer/dashboard`,
  ])('does not broaden shared access to %s', destination => {
    expect(isSharedPostLoginDestination(destination)).toBe(false);
    expect(resolveRoleCompatiblePostLoginUrl(destination, 'student', ['student'])).toBe(getRoleDestinationUrl('student'));
  });

  it.each(['/apps/sam-gov', '/apps/grants', '/apps/sam-gov/start-trial', '/apps/grants/start-trial', '/store/trial?resume=1'])('returns a default student to the shared account surface %s without changing role', path => {
    expect(resolveRoleCompatiblePostLoginUrl(path, 'student', ['student'])).toBe(`${siteUrls.site}${path}`);
  });
  it.each(['/apps/sam-gov/admin', '/apps/grants/other-user', '/store/trial/admin'])('does not broaden shared destinations to %s', path => {
    expect(resolveRoleCompatiblePostLoginUrl(path, 'student', ['student'])).toBe(getRoleDestinationUrl('student'));
  });
  it('keeps community outside the learner portal without granting learner admission', () => {
    expect(resolveRoleCompatiblePostLoginUrl('/community', 'student', ['student'])).toBe(`${siteUrls.lms}/community`);
    expect(resolveRoleCompatiblePostLoginUrl('/employer/dashboard', 'student', ['student'])).toBe(getRoleDestinationUrl('student'));
  });
});
