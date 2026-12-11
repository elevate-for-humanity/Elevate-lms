import { describe, expect, it } from 'vitest';
import { resolveRoleCompatiblePostLoginUrl } from '@/lib/auth/post-login-redirect';
import { getRoleDestinationUrl } from '@/lib/auth/role-destinations';
import { HVAC_COURSE_ID, HVAC_WORKBOOK_SLUG } from '@/lib/lms/hvac-workbook-contract';
import { siteUrls } from '@/lib/utils/site-urls';

const course = `/lms/courses/${HVAC_COURSE_ID}`;
const classroom = '/programs/hvac-technician/teach';
const workbook = `/workbooks/${HVAC_WORKBOOK_SLUG}#section-12`;

describe('HVAC teaching sign-in returns', () => {
  it.each(['program_holder', 'instructor'])('keeps verified %s teaching destinations on the LMS', role => {
    expect(resolveRoleCompatiblePostLoginUrl(course, role))
      .toBe(`${siteUrls.lms}/programs/hvac-technician/course`);
    for (const path of [classroom, workbook]) {
      expect(resolveRoleCompatiblePostLoginUrl(path, role)).toBe(siteUrls.lms + path);
    }
    for (const path of [course + '/management', '/lms/courses/unrelated', 'https://example.org' + course]) {
      expect(resolveRoleCompatiblePostLoginUrl(path, role)).toBe(getRoleDestinationUrl(role));
    }
  });

  it('preserves learner routing for a holder who also has a confirmed learner role', () => {
    expect(resolveRoleCompatiblePostLoginUrl(course, 'program_holder', ['program_holder', 'student']))
      .toBe(siteUrls.lms + course);
  });

  it('does not map an unrelated staff login onto a course', () => {
    expect(resolveRoleCompatiblePostLoginUrl(course, 'staff')).toBe(getRoleDestinationUrl('staff'));
  });
});
