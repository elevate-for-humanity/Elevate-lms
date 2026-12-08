import { verifyPortalPreviewHandoff } from './portal-preview-handoff';

export const COURSE_PREVIEW_COOKIE = 'elevate_course_preview';

export function isCoursePreviewStaff(profile: { role?: string | null; is_active?: boolean | null; suspended?: boolean | null } | null) {
  return Boolean(profile && ['admin', 'super_admin', 'staff'].includes(profile.role ?? '')
    && profile.is_active !== false && profile.suspended !== true);
}

/** Routing only. Protected pages still verify the session, actor, and course. */
export function hasMatchingCoursePreview(pathname: string, token?: string): boolean {
  if (!token) return false;
  const course = /^\/lms\/courses\/([^/]+)(?:\/lessons\/[^/]+)?\/?$/.exec(pathname);
  return Boolean(course && verifyPortalPreviewHandoff(token)?.targetId === course[1]);
}
