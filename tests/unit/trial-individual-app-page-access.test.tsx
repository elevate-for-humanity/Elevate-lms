// @vitest-environment node
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ status: 'trial', lookups: [] as any[] }));
vi.mock('next/navigation', () => ({ redirect: (href: string) => { throw new Error(`REDIRECT:${href}`); } }));
vi.mock('@/lib/apps/sync-subscription', () => ({
  appSubscriptionUpgradeUrl: (slug: string) => `/store/apps/${slug}`,
  syncIndividualAppSubscription: async (userId: string, appSlug: string) => ({ user_id: userId, app_slug: appSlug, status: state.status, plan: 'starter', trial_ends_at: new Date(Date.now() + 86400000).toISOString() }),
}));
vi.mock('@/apps/marketing/app/apps/sam-gov/SamGovApp', () => ({ SamGovApp: 'sam-gov-app' }));
vi.mock('@/apps/marketing/app/apps/grants/GrantsApp', () => ({ GrantsApp: 'grants-app' }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: 'ordinary-student-owner', email: 'owner@example.com' } } }) },
  from(table: string) {
    const filters: Record<string, unknown> = {};
    const q: any = {
      select: () => q, eq: (key: string, value: unknown) => { filters[key] = value; return q; },
      in: () => q, order: () => q, limit: () => q, maybeSingle: () => q,
      then(resolve: any) {
        state.lookups.push({ table, filters });
        return Promise.resolve({ data: table === 'user_app_subscriptions' ? { user_id: filters.user_id, app_slug: filters.app_slug, status: 'trial' } : [], error: null }).then(resolve);
      },
    }; return q;
  },
}) }));
import SamGovPage from '@/apps/marketing/app/apps/sam-gov/page';
import GrantsPage from '@/apps/marketing/app/apps/grants/page';
function findApp(node: any, tag: string): any {
  if (Array.isArray(node)) return node.map(child => findApp(child, tag)).find(Boolean);
  if (!React.isValidElement(node)) return null;
  if (node.type === tag) return node;
  return findApp((node.props as any).children, tag);
}
beforeEach(() => { state.status = 'trial'; state.lookups = []; });
describe.each([['sam-gov', SamGovPage, 'sam-gov-app'], ['grants', GrantsPage, 'grants-app']] as const)('%s student-owned trial route', (slug, Page, tag) => {
  it('renders the actual app page using its own user-scoped entitlement without a global role promotion', async () => {
    const page = await Page({ searchParams: Promise.resolve({}) });
    const app = findApp(page, tag);
    expect(app?.props).toMatchObject({ user: { id: 'ordinary-student-owner' }, subscription: { app_slug: slug, status: 'trial' } });
    expect(state.lookups).toContainEqual({ table: 'user_app_subscriptions', filters: { user_id: 'ordinary-student-owner', app_slug: slug } });
    expect(state.lookups.some(row => row.table === 'profiles' || row.table === 'organization_users')).toBe(false);
  });
  it('keeps the app-specific subscription gate when that trial is inactive', async () => {
    state.status = 'expired'; await expect(Page({ searchParams: Promise.resolve({}) })).rejects.toThrow(`REDIRECT:/store/apps/${slug}`);
  });
});
