import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ update: vi.fn(), fetch: vi.fn() }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: {
  getSession: async () => ({ data: { session: { user: { id: 'learner' } } } }),
  updateUser: state.update,
} }) }));

import ResetPasswordForm from '@/apps/lms/app/reset-password/ResetPasswordForm';

beforeEach(() => {
  vi.clearAllMocks();
  state.update.mockResolvedValue({ error: null });
  state.fetch.mockResolvedValue({ ok: true, json: async () => ({ path: '/onboarding/learner' }) });
  vi.stubGlobal('fetch', state.fetch);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function setPassword(portal?: string) {
  render(<ResetPasswordForm mode="recovery" portal={portal} />);
  const password = await screen.findByPlaceholderText('At least 8 characters');
  fireEvent.change(password, { target: { value: 'fixture-password' } });
  fireEvent.change(screen.getByPlaceholderText('Repeat new password'), { target: { value: 'fixture-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Update Password' }));
}

describe('password setup completion', () => {
  it.each(['/onboarding/learner', '/lms/dashboard', '/apprentice?program=barber-apprenticeship'])('continues to the verified enrollment destination %s', async path => {
    state.fetch.mockResolvedValue({ ok: true, json: async () => ({ path }) });
    await setPassword();
    expect(await screen.findByRole('link', { name: 'Continue to Your Portal' })).toHaveAttribute('href', path);
    expect(state.fetch).toHaveBeenCalledWith('/api/auth/resolve-portal', { credentials: 'include' });
    expect(state.update).toHaveBeenCalledWith({ password: 'fixture-password' });
  });
  it.each([
    ['employer', '/employer/dashboard'],
    ['program-holder', '/program-holder/onboarding'],
    ['host-shop', '/host-shop/onboarding'],
  ])('preserves the dedicated %s setup destination', async (portal, destination) => {
    await setPassword(portal);
    expect(await screen.findByRole('link', { name: 'Continue to Your Portal' })).toHaveAttribute('href', destination);
    expect(state.fetch).not.toHaveBeenCalled();
  });
  it.each(['provider', 'malformed', 'offsite'])('reports successful password update separately from %s navigation failure', async failure => {
    if (failure === 'provider') state.fetch.mockRejectedValue(new Error('Unavailable'));
    else state.fetch.mockResolvedValue({ ok: true, json: async () => ({ path: failure === 'offsite' ? 'https://attacker.invalid/' : null }) });
    await setPassword();
    expect(await screen.findByRole('link', { name: 'Continue to Sign In' })).toHaveAttribute('href', '/login');
    expect(screen.getByText('Password updated!')).toBeInTheDocument();
    expect(screen.getByText('Your password was updated, but we could not load your next step. Sign in to continue.')).toBeInTheDocument();
  });
  it('does not announce success or resolve a portal if changing the password fails', async () => {
    state.update.mockResolvedValue({ error: new Error('Password update rejected') });
    await setPassword();
    expect(await screen.findByText('Password update rejected')).toBeInTheDocument();
    expect(state.fetch).not.toHaveBeenCalled();
    expect(screen.queryByText('Password updated!')).not.toBeInTheDocument();
  });
});
