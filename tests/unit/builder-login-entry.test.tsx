import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ assign: vi.fn(), profile: vi.fn() }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: state.profile }) }) }) }) }));
import LoginPage from '@/apps/lms/app/login/page';
const realWindow = window;
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
it('shows builder sign-in and returns a verified new customer without a learner profile to the builder', async () => {
  vi.stubGlobal('window', new Proxy(realWindow, { get(target, key) {
    if (key === 'location') return { search: '?redirect=%2Fapps%2Fwebsite-builder', assign: state.assign };
    return Reflect.get(target, key);
  } }));
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ success: true, user: { id: 'new-customer' } }))
    .mockResolvedValueOnce(Response.json({ user: { id: 'new-customer' }, profile: null, secondaryRoles: [] })));
  state.profile.mockResolvedValue({ data: null, error: null });
  render(<LoginPage />);
  await screen.findByRole('heading', { name: 'Website Builder Sign In' });
  expect(screen.queryByRole('heading', { name: 'Student and Partner Login' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Create one' })).toHaveAttribute('href', '/signup?redirect=%2Fapps%2Fwebsite-builder');
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'customer@fixture.test' } });
  fireEvent.change(screen.getByLabelText('Password', { exact: true }), { target: { value: 'local-test-password' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Sign in', exact: true }).closest('form')!);
  await waitFor(() => expect(state.assign).toHaveBeenCalledWith('https://www.elevateforhumanity.org/apps/website-builder'));
});
