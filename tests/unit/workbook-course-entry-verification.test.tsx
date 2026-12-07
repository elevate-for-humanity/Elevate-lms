import { expect, it, vi } from 'vitest';
import { AuthRetryableFetchError } from '@supabase/supabase-js';
import { BOOKKEEPING_COURSE_ID } from '@/lib/lms/bookkeeping-workbook-contract';

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), read: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: mocks.getUser }, from: mocks.read }),
}));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({ from: mocks.read }) }));
vi.mock('@/lib/admin/course-preview', () => ({ resolveCoursePreview: async () => ({ active: false }) }));
vi.mock('@/lib/admin/portal-preview', () => ({
  resolvePortalPreviewSubject: async () => ({ userId: '', previewing: false }),
}));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/apprentice/workbook' }),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => { throw new Error('redirect ' + path); },
  notFound: () => { throw new Error('not found'); },
}));
import { requireRole } from '@/lib/auth/require-role';
import MyCoursesPage from '@/apps/lms/app/lms/courses/page';
import CoursePage from '@/apps/lms/app/lms/courses/[courseId]/page';
import LessonPage from '@/apps/lms/app/lms/courses/[courseId]/lessons/[lessonId]/page';
import ApprenticeLayout from '@/apps/lms/app/apprentice/layout';

const course = () => CoursePage({ params: Promise.resolve({ courseId: BOOKKEEPING_COURSE_ID }) });
const lesson = () => LessonPage({ params: Promise.resolve({ courseId: BOOKKEEPING_COURSE_ID, lessonId: 'fixture-lesson' }) });
const alias = () => ApprenticeLayout({ children: null });
const dashboard = () => requireRole(['student', 'learner']);

it.each([['dashboard', dashboard], ['course list', MyCoursesPage], ['course', course], ['lesson', lesson], ['apprentice shell', alias]] as const)(
  'keeps the %s on its protected retry boundary when session verification times out',
  async (_name, entry) => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: new AuthRetryableFetchError('provider timeout', 0) });
    await expect(entry()).rejects.toThrow('AUTH_VERIFICATION_UNAVAILABLE');
    expect(mocks.read).not.toHaveBeenCalled();
  },
);
