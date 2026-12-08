// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextRequest } from 'next/server';
import { POST as issue } from '@/apps/admin/app/api/admin/select-employer/route';
import { POST as exchange } from '@/apps/lms/app/api/admin/select-employer/route';
import { resolveEmployerAdminPreview } from '@/lib/admin/employer-preview';
import EmployerDashboard from '@/apps/lms/app/employer/dashboard/page';

vi.mock('@/lib/config/platform-config', () => ({ PLATFORM_DEFAULTS: { orgName: 'Elevate for Humanity', supportPhone: '555-0100' } }));
vi.mock('lucide-react', () => ({ Briefcase: () => null, Users: () => null, FileText: () => null, Shield: () => null, Building2: () => null, TrendingUp: () => null }));

vi.mock('@/lib/employer/apprenticeship-dashboard-data', () => ({ loadEmployerApprenticeshipData: vi.fn() }));
vi.mock('@/lib/orchestration/state-machine', () => ({ getEmployerState: vi.fn() }));

const st = vi.hoisted(() => ({
  primary: 'staff', extra: ['admin'], suspended: false, ownerVerified: false,
  sessionCookie: '', consultedOwners: [] as string[],
}));
const target = { id: 'employer-a', owner_user_id: 'owner-a', approved: false, company_name: 'Company A' };
const adminDb = { from(table: string) {
  if (table === 'user_roles') return { select: () => ({ eq: async () => ({ data: st.extra.map(name => ({ roles: { name } })) }) }) };
  return { select: () => ({ eq: (_: string, id: string) => ({ maybeSingle: async () => {
    if (table === 'employers') return { data: id === target.id ? target : null };
    if (id === 'owner-a') { st.consultedOwners.push(id); return { data: { verified: st.ownerVerified } }; }
    return { data: { id: 'actor', role: st.primary, is_active: true, suspended: st.suspended, verified: true } };
  } }) }) };
} };
vi.mock('@/lib/auth/require-role', () => ({
  enforceArchivedHostShopScope: async (_: string, __: string, roles: string[]) => roles,
  requireRole: async () => ({ user: { id: 'actor' }, effectiveRoles: [st.primary, ...st.extra] }),
}));
vi.mock('@/lib/admin/guards', () => ({ apiRequireRoles: async (_request: Request, roles: string[]) =>
  [st.primary, ...st.extra].some(r => roles.includes(r)) ? { id: 'actor' } : { error: new Response(null, { status: 403 }) } }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => adminDb }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => adminDb }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: st.sessionCookie }) }) }));
vi.mock('@/lib/routing/portal-map', () => ({ LMS_HOST: 'https://lms.qa.example', ADMIN_HOST: 'https://admin.qa.example', MARKETING_HOST: 'https://marketing.qa.example' }));
vi.mock('@/components/portal/BusinessNetworkCard', () => ({ BusinessNetworkCard: () => null }));
vi.mock('@/components/employer/WorkforceLiveWidget', () => ({ default: () => null }));
vi.mock('@/components/dashboards/StateAwareDashboard', () => ({ StateAwareDashboard: () => null, SectionCard: () => null }));
const post = (host: string, payload: unknown) => new NextRequest(host + '/api/admin/select-employer', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
});
beforeEach(() => {
  vi.stubEnv('PORTAL_PREVIEW_SIGNING_SECRET', 'isolated-preview-fixture-key');
  st.primary = 'staff'; st.extra = ['admin']; st.suspended = false; st.ownerVerified = false;
  st.sessionCookie = ''; st.consultedOwners.length = 0;
});
async function startPreview() {
  const result = await issue(post('https://admin.qa.example', { employer_id: 'employer-a' }));
  expect(result.status).toBe(200);
  const minted = await result.json();
  expect(minted.preview_url).toBe('https://lms.qa.example/api/admin/select-employer');
  return minted.preview_handoff;
}
async function redeem(handoff: string) {
  return exchange(post('https://lms.qa.example', { handoff }));
}
it('moves a secondary platform administrator through issuance, exchange and render on the configured LMS origin', async () => {
  const response = await redeem(await startPreview());
  expect(response.status).toBe(303);
  expect(response.headers.get('location')).toBe('https://lms.qa.example/employer/dashboard');
  st.sessionCookie = response.cookies.get('elevate_employer_preview_session')!.value;
  expect(await resolveEmployerAdminPreview()).toMatchObject({ actorId: 'actor', employerId: 'employer-a' });
  const html = renderToStaticMarkup(await EmployerDashboard());
  expect(html).toContain('Application Under Review');
  expect(html).toContain('href="https://admin.qa.example/employers/employer-a/setup"');
  expect(html).not.toContain('href="/employer/setup"');
  expect(st.consultedOwners).toEqual(['owner-a']);
  st.extra = [];
  expect(await resolveEmployerAdminPreview()).toBeNull();
});
it('rejects organization-only issuance and revalidates an already issued handoff after privilege removal or suspension', async () => {
  const token = await startPreview();
  st.extra = ['org_admin'];
  expect((await issue(post('https://admin.qa.example', { employer_id: 'employer-a' }))).status).toBe(403);
  expect((await redeem(token)).status).toBe(403);
  st.extra = ['admin']; st.suspended = true;
  expect((await redeem(token)).status).toBe(403);
});
