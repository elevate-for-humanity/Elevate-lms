import { verifyPortalPreviewHandoff } from './portal-preview-handoff';

export const COURSE_PREVIEW_COOKIE = 'elevate_course_preview';

/** Routing only. Protected pages still verify the session, actor, and course. */
export function hasMatchingCoursePreview(pathname: string, token?: string): boolean {
  if (!token) return false;
  const course = /^\/lms\/courses\/([^/]+)(?:\/lessons\/[^/]+)?\/?$/.exec(pathname);
  return Boolean(course && verifyPortalPreviewHandoff(token)?.targetId === course[1]);
}
