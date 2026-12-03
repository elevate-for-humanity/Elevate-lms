import { beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  APPRENTICE_POLICY_KEYS,
  APPRENTICE_POLICY_VERSION,
} from '@/lib/apprenticeship/apprentice-policy';
const state = vi.hoisted(() => ({ tables: {} as Record<string, any[]>, fail: '' }));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    from: (table: string) => {
      const q: any = {};
      for (const op of ['select', 'eq', 'in', 'or', 'order', 'limit']) q[op] = () => q;
      const result = () => ({
        data: state.tables[table] || [],
        error: table === state.fail ? { message: 'Unavailable' } : null,
      });
      q.then = (resolve: any) => resolve(result());
      q.maybeSingle = async () => ({ ...result(), data: state.tables[table]?.[0] || null });
      return q;
    },
  }),
}));
vi.mock('@/lib/apprenticeship/published-lesson-progress', () => ({
  loadPublishedLessonProgress: async () => ({ totalLessons: 14, completedLessons: 0, percent: 0 }),
}));
import ApprenticeHomePanel from '@/components/apprenticeship/ApprenticeHomePanel';
const home = (supportPanels?: React.ReactNode, courseId?: string) =>
  ApprenticeHomePanel({
    userId: 'learner',
    programSlug: 'cosmetology-apprenticeship',
    runtime: {
      enrollment: { course_id: courseId, orientation_completed_at: '2026-01-01' },
      placement: { supervisor_user_id: 'supervisor' },
    } as any,
    billing: { required: false } as any,
    supportPanels,
  });
beforeEach(() => {
  state.fail = '';
  state.tables = {
    license_agreement_acceptances: [{ accepted_at: '2026-01-01' }],
    profiles: [{ first_name: 'Learner' }],
    apprentices: [{ created_at: '2026-01-01' }],
    agreement_acceptances: Object.values(APPRENTICE_POLICY_KEYS).map((agreement_key) => ({
      agreement_key,
      agreement_version: APPRENTICE_POLICY_VERSION,
    })),
  };
});
it('keeps completed setup and orientation out of the landing page', async () => {
  const html = renderToStaticMarkup(await home());
  expect(html).toContain('Welcome, Learner');
  expect(html).toContain('No new alerts');
  for (const clutter of [
    'Explore programs',
    'Your visual orientation',
    'Review and sign',
    'Course chapters',
    'Payment dates',
  ])
    expect(html).not.toContain(clutter);
});
it('alerts only for required documents that are not approved', async () => {
  state.tables.apprentice_document_types = [
    { document_type: 'agreement', is_required: true },
    { document_type: 'license', is_required: true },
  ];
  state.tables.documents = [
    { document_type: 'agreement', status: 'verified' },
    { document_type: 'license', status: 'rejected' },
  ];
  const html = renderToStaticMarkup(await home());
  expect(html).toContain('1 required item needs attention');
  expect(html).not.toContain('No new alerts');
});
it('does not claim the dashboard is clear when its data failed to load', async () => {
  state.fail = 'notifications';
  const html = renderToStaticMarkup(await home());
  expect(html).toContain('Some alerts could not load');
  expect(html).not.toContain('No new alerts');
});

it('renders the support cards in the default dashboard view', async () => {
  const html = renderToStaticMarkup(await home(<section>Practical services and refund information</section>));
  expect(html).toContain('Practical services and refund information');
});

it('offers schedule setup first for a paid learner with unconfirmed study times', async () => {
  state.tables.program_enrollments = [
    { status: 'active', amount_paid_cents: 498000, total_program_fee: 4980, balance_remaining: 0 },
  ];
  state.tables.apprenticeship_theory_schedules = [{ learner_confirmed_at: null }];
  const html = renderToStaticMarkup(await home(undefined, 'assigned-course'));
  expect(html).toContain('Set my study times');
  expect(html).toContain('View course outline');
  expect(html).toContain('My Workbook');
  expect(html).toContain('Tuition paid in full.');
  expect(html).not.toContain('Continue Learning');

  state.tables.apprenticeship_theory_schedules = [{ learner_confirmed_at: '2026-12-03T12:00:00Z' }];
  const confirmedHtml = renderToStaticMarkup(await home(undefined, 'assigned-course'));
  expect(confirmedHtml).toContain('Continue Learning');
  expect(confirmedHtml).not.toContain('Set my study times');
});
