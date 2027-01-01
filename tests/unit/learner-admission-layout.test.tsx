import { beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const state = vi.hoisted(() => ({ pathname: '/lms/dashboard', admitted: false, previewing: false, completedRead: false, careerServices: false }));
const admission = vi.hoisted(() => vi.fn(async () => state.admitted));
vi.mock('next/headers', () => ({ headers: async () => new Map([['x-pathname', state.pathname]]) }));
vi.mock('next/navigation', () => ({ redirect: (path: string) => { throw new Error(`redirect:${path}`); } }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'learner', email: 'qa@example.invalid' } } }) } }) }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: 'student' } }) }) }) }) }) }));
vi.mock('@/lib/billing/access-hold', () => ({ getBillingHold: async () => ({ held: false, sources: [] }) }));
vi.mock('@/lib/admin/portal-preview', () => ({ resolvePortalPreviewSubject: async () => ({ userId: 'learner', previewing: state.previewing }) }));
vi.mock('@/lib/learner/approved-paid-admission.mjs', () => ({ hasApprovedPaidLearnerEnrollment: admission, hasCareerServicesEnrollment: async () => state.careerServices, hasCompletedLearnerRecordAccess: async () => state.completedRead }));
vi.mock('@/lib/apprenticeship/beauty-payment-gate.mjs', () => ({ loadBeautyPaymentGate: async () => null }));
vi.mock('@/components/apprenticeship/BeautyPaymentLock', () => ({ BeautyPaymentLock: () => <p>Locked</p> }));
vi.mock('@/components/lms/LearnerWorkspaceLayout', () => ({ default: ({ children }: { children: React.ReactNode }) => <section>{children}</section> }));
import Layout from '@/apps/lms/app/lms/(app)/layout';
const render = async () => renderToStaticMarkup(await Layout({ children: <p>Route content</p> }));
beforeEach(() => { state.pathname = '/lms/dashboard'; state.admitted = false; state.previewing = false; state.completedRead = false; state.careerServices = false; admission.mockClear(); });

it.each([
  '/lms/payments',
  '/lms/payments/invoice',
  '/lms/enroll',
  '/lms/enroll/program',
  '/lms/apply',
  '/lms/apply/status',
  '/lms/documents',
  '/lms/documents/upload',
  '/lms/certification/upload',
  '/lms/agreements',
  '/lms/onboarding',
  '/lms/profile',
  '/lms/handbook',
  '/lms/orientation',
  '/lms/legal/enrollment-agreement',
  '/lms/legal/student-handbook',
  '/lms/legal/privacy',
  '/lms/legal/student-mou',
  '/lms/legal/apprenticeship-agreement',
])('allows pending applicants to reach %s', async pathname => {
  state.pathname = pathname;
  expect(await render()).toContain('Route content');
  expect(admission).not.toHaveBeenCalled();
});
it.each([
  '/lms/dashboard',
  '/lms/courses/example',
  '/lms/payments-private',
  '/lms/enrollment-materials',
  '/lms/apply/coursework',
  '/lms/documents/course-materials',
  '/lms/certification/upload/other',
  '/lms/onboarding/coursework',
  '/lms/legal/other-materials',
])('continues to deny protected route %s', async pathname => {
  state.pathname = pathname;
  await expect(render()).rejects.toThrow('redirect:/lms/access-pending');
});
it('preserves admitted learner access', async () => {
  state.admitted = true;
  expect(await render()).toContain('Route content');
});
it('retains validated read-only administrator preview', async () => {
  state.previewing = true;
  state.pathname = '/lms/calendar';
  expect(await render()).toContain('learner records are read-only');
  expect(admission).not.toHaveBeenCalled();
});

it.each(['/lms/career','/lms/resume-builder','/lms/jobs','/lms/placement'])('does not redirect career services with an active or completed enrollment through paid admission: %s',async pathname=>{
 state.pathname=pathname;state.careerServices=true;expect(await render()).toContain('Route content');expect(admission).not.toHaveBeenCalled();
});
it.each(['/lms/career','/lms/resume-builder','/lms/jobs','/lms/placement'])('redirects career services without a qualifying enrollment: %s',async pathname=>{
 state.pathname=pathname;state.careerServices=false;await expect(render()).rejects.toThrow('redirect:/lms/access-pending');
});
it('preserves completed learner historical records without reopening paid coursework',async()=>{
 state.completedRead=true;
 state.pathname='/lms/dashboard';expect(await render()).toContain('Route content');
 state.pathname='/lms/progress';expect(await render()).toContain('Route content');
 state.pathname='/lms/quizzes';await expect(render()).rejects.toThrow('redirect:/lms/access-pending');
});
