import { beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ getUser: vi.fn(), redirect: vi.fn((url: string) => { throw new Error(`REDIRECT:${url}`); }) }));
vi.mock('next/navigation', () => ({ redirect: state.redirect }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: state.getUser } }) }));
import StartTrialPage from '@/apps/marketing/app/apps/website-builder/start-trial/page';
beforeEach(() => vi.clearAllMocks());
it('takes a first-time visitor straight to account creation with the owning builder URL', async () => {
  state.getUser.mockResolvedValue({ data: { user: null } });
  await expect(StartTrialPage()).rejects.toThrow('REDIRECT:');
  const target = new URL(state.redirect.mock.calls[0][0]);
  expect(target.pathname).toBe('/signup');
  expect(target.searchParams.get('redirect')).toBe('https://www.elevateforhumanity.org/apps/website-builder');
});
it('keeps an existing verified user on the entitlement-checked builder route', async () => {
  state.getUser.mockResolvedValue({ data: { user: { id: 'existing-customer' } } });
  await expect(StartTrialPage()).rejects.toThrow('REDIRECT:/apps/website-builder');
});
