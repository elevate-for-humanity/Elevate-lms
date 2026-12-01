import { beforeEach, expect, it, vi } from 'vitest';
import { Children, isValidElement, type ReactNode, type ReactElement } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
const state = vi.hoisted(() => ({ reads: [] as Array<{ table: string; lower?: number; upper?: number; filters: string[] }>, insert: vi.fn(), auth: vi.fn(), redirect: vi.fn(), failed: '' }));
vi.mock('@/lib/auth/require-role', () => ({ requireRole: state.auth }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => database() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => { throw new Error('admin must not use scoped client'); } }));
vi.mock('next/navigation', () => ({ redirect: state.redirect }));
import { getCrmContactCount, getCrmOpenDeals } from '@/lib/crm/admin-hub-data';
import CRMHubPage from '@/apps/admin/app/crm/page';
import NewDealPage from '@/apps/admin/app/crm/deals/new/page';

function database() {
  return { from(table: string) {
    const read: (typeof state.reads)[number] = { table, filters: [] };
    state.reads.push(read);
    const q = {
      select: () => q, order: () => q, limit: () => q,
      eq: (column: string, value: string) => { read.filters.push(`${column}:eq:${value}`); return q; },
      gte: (column: string, value: string) => { read.filters.push(`${column}:gte:${value}`); return q; },
      not: (column: string, operator: string, value: string) => { read.filters.push(`${column}:${operator}:${value}`); return q; },
      range: (lower: number, upper: number) => { read.lower = lower; read.upper = upper; return q; },
      insert: (value: unknown) => { state.insert(value); return q; },
      then: (resolve: (value: unknown) => unknown) => {
        let data: unknown[] = [];
        if (table === 'crm_contacts') data = read.lower === 0 ? Array.from({ length: 500 }, (_, i) => ({ id: `contact${i}`, email: `person${i}@example.invalid` })) : [{ id: 'last-contact', email: 'shared@example.invalid' }];
        if (table === 'marketing_contacts') data = [{ id: 'inquiry', email: ' SHARED@EXAMPLE.INVALID ' }, { id: 'no-email-inquiry', email: null }];
        if (table === 'crm_deals') data = [{ id: 'deal1', title: 'Open proposal', value: 125.5, stage: 'Proposal', expected_close_date: null }];
        return Promise.resolve({ data, count: 0, error: state.failed === table ? { code: '42501' } : null }).then(resolve);
      },
    };
    return q;
  } } as unknown as SupabaseClient;
}
beforeEach(() => {
  vi.clearAllMocks();state.reads.length = 0;state.failed = '';
  state.auth.mockResolvedValue({ user: { id: 'admin' }, profile: { id: 'admin', role: 'admin' }, effectiveRoles: ['admin'] });
});
it('counts deduplicated CRM and marketing contact identities beyond the API page limit', async () => {
  expect(await getCrmContactCount(database())).toBe(502);
  expect(state.reads.map(r => r.table)).toEqual(['crm_contacts','crm_contacts','marketing_contacts']);
  expect(state.reads[1].lower).toBe(500);
});
it('fails a denied contact source rather than returning a partial count', async () => {
  state.failed = 'marketing_contacts';
  await expect(getCrmContactCount(database())).rejects.toThrow('CRM contact count is unavailable');
});
it('loads the canonical deal title/value/stage source and excludes closed deals', async () => {
  expect(await getCrmOpenDeals(database())).toMatchObject([{ title: 'Open proposal', value: 125.5 }]);
  expect(state.reads[0].table).toBe('crm_deals');
  expect(state.reads[0].filters).toContain('stage:in:("Closed Won","Closed Lost",closed_won,closed_lost)');
});
function actionFrom(node: ReactNode): undefined | ((data: FormData) => Promise<void>) {
  if (!isValidElement(node)) return undefined;
  const el = node as ReactElement<{ children?: ReactNode; action?: (data: FormData) => Promise<void> }>;
  if (el.type === 'form') return el.props.action;
  for (const child of Children.toArray(el.props.children)) { const action = actionFrom(child); if (action) return action; }
}
it('saves a $125.50 deal as 125.50 dollars, not 12550', async () => {
  const tree = await NewDealPage();
  const action = actionFrom(tree);expect(action).toBeTypeOf('function');
  const form = new FormData();form.set('value','125.50');form.set('title','Verified deal');form.set('stage','Proposal');
  await action!(form);
  expect(state.insert).toHaveBeenCalledWith(expect.objectContaining({ value: 125.5 }));
  expect(state.auth).toHaveBeenCalledTimes(2);
  expect(state.redirect).toHaveBeenCalledWith('/crm/deals');
});

it('hub uses CRM contacts/followups/deals and future scheduled_at rather than legacy profile/workforce sources', async () => {
  const tree = await CRMHubPage();
  expect(state.reads.some(read => ['profiles','follow_ups'].includes(read.table))).toBe(false);
  expect(state.reads.some(read => read.table === 'crm_follow_ups')).toBe(true);
  const appointmentRead = state.reads.find(read => read.table === 'appointments');
  expect(appointmentRead?.filters.some(filter => filter.startsWith('scheduled_at:gte:'))).toBe(true);
  expect(appointmentRead?.filters).toContain('status:eq:scheduled');
  expect(JSON.stringify(tree)).toContain('125.5');
});
