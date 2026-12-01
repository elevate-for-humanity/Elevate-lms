import { beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
const state = vi.hoisted(() => ({
  auth: vi.fn(), admin: vi.fn(), session: vi.fn(), query: vi.fn(), select: vi.fn(), eq: vi.fn(), notFound: vi.fn(),
}));
vi.mock('@/lib/auth/require-role', () => ({ requireRole: state.auth }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: state.admin }));
vi.mock('@/lib/supabase/server', () => ({ createClient: state.session }));
vi.mock('next/navigation', () => ({ notFound: state.notFound }));
import DealDetailPage from '@/apps/admin/app/crm/deals/[id]/page';
import { ADMIN_ROLES } from '@/lib/rbac/role-matrix';
const params = () => ({ params: Promise.resolve({ id: 'd50f1089-67bf-4712-a935-8cfa61ee9782' }) });
beforeEach(() => {
  vi.clearAllMocks();
  state.auth.mockResolvedValue({ user: { id: 'admin' }, profile: { id: 'admin', role: 'admin' }, effectiveRoles: ['admin'] });
  state.query.mockResolvedValue({ data: { id: 'd50f1089-67bf-4712-a935-8cfa61ee9782', title: 'Actual training proposal', company_name: 'Example company', stage: 'Proposal', value: 125.5, probability: 50, notes: 'Recorded notes', expected_close_date: '2026-12-15', created_at: '2026-12-01T12:00:00Z', updated_at: null, closed_at: null }, error: null });
  const q = { select: (value: string) => { state.select(value);return q; }, eq: (key: string, value: string) => { state.eq(key,value);return q; }, maybeSingle: state.query };
  state.admin.mockResolvedValue({ from: () => q });state.session.mockResolvedValue({ from: () => q });
  state.notFound.mockImplementation(() => { throw new Error('NOT_FOUND'); });
});
it('opens the requested real CRM deal with dollar values and recorded fields', async () => {
  const html = renderToStaticMarkup(await DealDetailPage(params()));
  expect(state.auth).toHaveBeenCalledWith(ADMIN_ROLES);
  expect(state.eq).toHaveBeenCalledWith('id', 'd50f1089-67bf-4712-a935-8cfa61ee9782');
  expect(html).toContain('Actual training proposal');expect(html).toContain('$125.50');expect(html).toContain('Recorded notes');
  expect(html).toContain('href="/crm/deals"');expect(state.session).not.toHaveBeenCalled();
});
it('preserves scoped staff session access', async () => {
  state.auth.mockResolvedValue({ user: { id: 'staff' }, profile: { id: 'staff', role: 'staff' }, effectiveRoles: ['staff'] });
  await DealDetailPage(params());expect(state.admin).not.toHaveBeenCalled();expect(state.session).toHaveBeenCalled();
});
it('does not load a deal for a rejected caller', async () => {
  state.auth.mockRejectedValue(new Error('unauthorized'));
  await expect(DealDetailPage(params())).rejects.toThrow('unauthorized');expect(state.query).not.toHaveBeenCalled();
});
it('distinguishes an unavailable query from a genuinely absent record', async () => {
  state.query.mockResolvedValueOnce({ data: null, error: { code: '42501' } });
  await expect(DealDetailPage(params())).rejects.toThrow('Deal details is unavailable');expect(state.notFound).not.toHaveBeenCalled();
  state.query.mockResolvedValueOnce({ data: null, error: null });
  await expect(DealDetailPage(params())).rejects.toThrow('NOT_FOUND');expect(state.notFound).toHaveBeenCalledTimes(1);
});
