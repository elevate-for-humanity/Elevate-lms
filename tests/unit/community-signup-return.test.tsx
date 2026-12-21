import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  params: new URLSearchParams(), signUp: vi.fn(), resend: vi.fn(), oauth: vi.fn(), push: vi.fn(), refresh: vi.fn(),
  settings: vi.fn(),
}));
vi.mock('@/hooks/useSafeSearchParams', () => ({ useSafeSearchParams: () => state.params }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: state.push, refresh: state.refresh }) }));
vi.mock('@/lib/supabase/public-config', () => ({ isSupabaseAuthConfigured: () => true }));
vi.mock('@/lib/supabase/client', () => ({
  createBrowserClient: () => ({ auth: { signUp: state.signUp, resend: state.resend, signInWithOAuth: state.oauth } }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: state.settings }) }) }),
  }),
}));
import SignupForm from '@/apps/lms/app/signup/SignupForm';
import SignupPage from '@/apps/lms/app/signup/page';

beforeEach(() => {
  vi.clearAllMocks();
  state.params = new URLSearchParams({ next: '/community' });
  state.signUp.mockResolvedValue({ data: { session: null, user: { id: 'new-network-member' } }, error: null });
  state.resend.mockResolvedValue({ error: null });
  state.oauth.mockResolvedValue({ error: null });
  state.settings.mockResolvedValue({ data: { value: true }, error: null });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

function fillAndSubmit(role = 'employer') {
  fireEvent.change(screen.getByLabelText('First Name'), { target: { value: 'Network' } });
  fireEvent.change(screen.getByLabelText('Last Name'), { target: { value: 'Member' } });
  fireEvent.change(screen.getByLabelText('Email Address'), { target: { value: 'network@fixture.test' } });
  fireEvent.change(screen.getByLabelText('Password', { exact: true }), { target: { value: 'lantern-river-meadow' } });
  fireEvent.change(screen.getByLabelText('Confirm Password'), { target: { value: 'lantern-river-meadow' } });
  fireEvent.change(screen.getByLabelText('I am interested in'), { target: { value: role } });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.submit(screen.getByRole('button', { name: 'Create Account', exact: true }).closest('form')!);
}
function expectCallback(value: string, destination = '/community') {
  const url = new URL(value);
  expect(url.origin).toBe(window.location.origin);
  expect(url.pathname).toBe('/auth/callback');
  expect(url.searchParams.get('next')).toBe(destination);
}

async function renderSignupPage(query: Record<string, string> = {}) {
  state.params = new URLSearchParams(query);
  render(await SignupPage({ searchParams: Promise.resolve(query) }));
}

function expectEveryLoginLink(destination: string) {
  const links = screen.getAllByRole('link').filter(link =>
    new URL(link.getAttribute('href')!, window.location.origin).pathname === '/login',
  );
  expect(links).toHaveLength(1);
  for (const link of links) {
    expect(link).toHaveAttribute('href', `/login?redirect=${encodeURIComponent(destination)}`);
  }
}

it('keeps every full-page login link aligned with selected Community before and after signup', async () => {
  await renderSignupPage();
  fireEvent.change(screen.getByLabelText('I am interested in'), { target: { value: 'community' } });
  expectEveryLoginLink('/community');
  fillAndSubmit('community');
  await screen.findByText('Account Created!');
  expectEveryLoginLink('/community');
});

const explicitPageReturns: Record<string, string>[] = [
  { next: '/lms/dashboard' },
  { redirect: 'https://www.elevateforhumanity.org/sites/2exclusive-platinum-cleaning/provider?source=network' },
  { next: '/community', redirect: '/lms/dashboard' },
];
it.each(explicitPageReturns)('preserves an explicit return in every full-page login link for %j', async query => {
  await renderSignupPage(query);
  fireEvent.change(screen.getByLabelText('I am interested in'), { target: { value: 'community' } });
  expectEveryLoginLink(query.next || query.redirect!);
});

const unavailablePageReturns: [Record<string, string>, string][] = [
  [{}, '/lms/dashboard'],
  [{ next: '/community' }, '/community'],
  [{ redirect: 'https://www.elevateforhumanity.org/sites/2exclusive-platinum-cleaning/provider' },
    'https://www.elevateforhumanity.org/sites/2exclusive-platinum-cleaning/provider'],
  [{ next: '/%malformed' }, '/lms/dashboard'],
];
it.each(unavailablePageReturns)('retains the page login link when registration is unavailable for %j', async (query, destination) => {
  state.settings.mockResolvedValue({ data: { value: false }, error: null });
  await renderSignupPage(query);
  expect(screen.queryByLabelText('I am interested in')).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('Account registration is temporarily unavailable');
  expectEveryLoginLink(destination);
});

it('keeps the community destination in verification and stores employer interest without granting a role', async () => {
  render(<SignupForm />);
  expect(screen.getByLabelText('I am interested in')).toHaveValue('community');
  expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login?redirect=%2Fcommunity');
  fillAndSubmit();
  await screen.findByText('Account Created!');
  const request = state.signUp.mock.calls[0][0];
  expectCallback(request.options.emailRedirectTo);
  expect(request.options.data.requested_role).toBe('employer');
  expect(request.options.data).not.toHaveProperty('role');
  expect(request).not.toHaveProperty('app_metadata');
  expect(screen.getByRole('link', { name: 'Already verified? Go to Login' })).toHaveAttribute('href', '/login?redirect=%2Fcommunity');
  expect(screen.getByText(/operating access requires Elevate approval/)).toBeInTheDocument();
});

it('retains the destination when resending verification', async () => {
  render(<SignupForm />); fillAndSubmit(); await screen.findByText('Account Created!');
  fireEvent.click(screen.getByRole('button', { name: 'Resend verification email' }));
  await screen.findByText('Email resent ✓');
  expectCallback(state.resend.mock.calls[0][0].options.emailRedirectTo);
});

it('reports a resend failure without claiming an email was sent', async () => {
  state.resend.mockResolvedValue({ error: new Error('upstream unavailable') });
  render(<SignupForm />); fillAndSubmit(); await screen.findByText('Account Created!');
  fireEvent.click(screen.getByRole('button', { name: 'Resend verification email' }));
  await screen.findByRole('alert');
  expect(screen.queryByText('Email resent ✓')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Resend verification email' })).toBeEnabled();
  state.resend.mockResolvedValue({ error: null });
  fireEvent.click(screen.getByRole('button', { name: 'Resend verification email' }));
  await screen.findByText('Email resent ✓');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it.each(['Google', 'GitHub'])('preserves the community return through %s OAuth', async provider => {
  render(<SignupForm />);
  fireEvent.click(screen.getByRole('button', { name: `Sign up with ${provider}` }));
  await waitFor(() => expect(state.oauth).toHaveBeenCalled());
  expectCallback(state.oauth.mock.calls[0][0].options.redirectTo);
});

it.each(['https://untrusted.invalid/community', '//untrusted.invalid', '/%malformed'])('rejects unsafe or malformed return destination %s', async destination => {
  state.params = new URLSearchParams({ next: destination });
  render(<SignupForm />);
  fireEvent.click(screen.getByRole('button', { name: 'Sign up with Google' }));
  await waitFor(() => expect(state.oauth).toHaveBeenCalled());
  expectCallback(state.oauth.mock.calls[0][0].options.redirectTo, '/lms/dashboard');
});

it('uses the legacy redirect parameter when supplied', async () => {
  state.params = new URLSearchParams({ redirect: '/community' });
  render(<SignupForm />); fillAndSubmit(); await screen.findByText('Account Created!');
  expectCallback(state.signUp.mock.calls[0][0].options.emailRedirectTo);
});

it('retains the full trusted cleaning-provider return in verification, resend, OAuth and the login link', async () => {
  const destination = 'https://www.elevateforhumanity.org/sites/2exclusive-platinum-cleaning/provider?source=network';
  state.params = new URLSearchParams({ next: destination });
  render(<SignupForm />);
  fireEvent.click(screen.getByRole('button', { name: 'Sign up with Google' }));
  await waitFor(() => expect(state.oauth).toHaveBeenCalled());
  expectCallback(state.oauth.mock.calls[0][0].options.redirectTo, destination);
  fillAndSubmit();
  await screen.findByText('Account Created!');
  expectCallback(state.signUp.mock.calls[0][0].options.emailRedirectTo, destination);
  fireEvent.click(screen.getByRole('button', { name: 'Resend verification email' }));
  await screen.findByText('Email resent ✓');
  expectCallback(state.resend.mock.calls[0][0].options.emailRedirectTo, destination);
  expect(screen.getByRole('link', { name: 'Already verified? Go to Login' })).toHaveAttribute('href', `/login?redirect=${encodeURIComponent(destination)}`);
});

it('continues an immediately authenticated signup to community without claiming verification is needed', async () => {
  vi.useFakeTimers();
  state.signUp.mockResolvedValue({ data: { session: { user: { id: 'new-network-member' } } }, error: null });
  render(<SignupForm />);
  await act(async () => { fillAndSubmit(); });
  expect(screen.getByText('Your account is ready. Continuing to your requested page…')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Resend verification email' })).not.toBeInTheDocument();
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(state.push).toHaveBeenCalledWith('/community');
});

it('uses selected community interest on bare signup for verification, resend and login without granting authority', async () => {
  state.params = new URLSearchParams();
  render(<SignupForm />);
  fillAndSubmit('community');
  await screen.findByText('Account Created!');
  const request = state.signUp.mock.calls[0][0];
  expectCallback(request.options.emailRedirectTo);
  expect(request.options.data.requested_role).toBe('community');
  expect(request.options.data).not.toHaveProperty('role');
  expect(request).not.toHaveProperty('app_metadata');
  expect(screen.getByRole('link', { name: 'Already verified? Go to Login' })).toHaveAttribute('href', '/login?redirect=%2Fcommunity');
  fireEvent.click(screen.getByRole('button', { name: 'Resend verification email' }));
  await screen.findByText('Email resent ✓');
  expectCallback(state.resend.mock.calls[0][0].options.emailRedirectTo);
});

it('continues an immediate session from bare signup to the selected community', async () => {
  vi.useFakeTimers();
  state.params = new URLSearchParams();
  state.signUp.mockResolvedValue({ data: { session: { user: { id: 'new-network-member' } } }, error: null });
  render(<SignupForm />);
  await act(async () => { fillAndSubmit('community'); });
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(state.push).toHaveBeenCalledWith('/community');
});

it.each(['Google', 'GitHub'])('uses selected community interest from bare signup through %s OAuth', async provider => {
  state.params = new URLSearchParams();
  render(<SignupForm />);
  fireEvent.change(screen.getByLabelText('I am interested in'), { target: { value: 'community' } });
  expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login?redirect=%2Fcommunity');
  fireEvent.click(screen.getByRole('button', { name: `Sign up with ${provider}` }));
  await waitFor(() => expect(state.oauth).toHaveBeenCalled());
  expectCallback(state.oauth.mock.calls[0][0].options.redirectTo);
});

it.each(['https://untrusted.invalid/community', '/%malformed'])('uses selected community as a safe fallback for invalid return %s', async next => {
  state.params = new URLSearchParams({ next });
  render(<SignupForm />);
  fillAndSubmit('community');
  await screen.findByText('Account Created!');
  expectCallback(state.signUp.mock.calls[0][0].options.emailRedirectTo);
});

it.each(['/lms/dashboard', 'https://www.elevateforhumanity.org/sites/2exclusive-platinum-cleaning/provider'])('preserves explicit trusted return %s when Community is selected', async next => {
  state.params = new URLSearchParams({ next });
  render(<SignupForm />);
  fillAndSubmit('community');
  await screen.findByText('Account Created!');
  expectCallback(state.signUp.mock.calls[0][0].options.emailRedirectTo, next);
});

it('updates the bare-signup fallback when the selected interest changes back to student', async () => {
  state.params = new URLSearchParams();
  render(<SignupForm />);
  fireEvent.change(screen.getByLabelText('I am interested in'), { target: { value: 'community' } });
  expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login?redirect=%2Fcommunity');
  fireEvent.change(screen.getByLabelText('I am interested in'), { target: { value: 'student' } });
  expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login?redirect=%2Flms%2Fdashboard');
  fireEvent.click(screen.getByRole('button', { name: 'Sign up with Google' }));
  await waitFor(() => expect(state.oauth).toHaveBeenCalled());
  expectCallback(state.oauth.mock.calls[0][0].options.redirectTo, '/lms/dashboard');
});

it('keeps a first-time Website Builder customer out of student onboarding and preserves verification, resend and OAuth returns', async () => {
  state.params = new URLSearchParams({ redirect: '/apps/website-builder' });
  render(await SignupPage({ searchParams: Promise.resolve({ redirect: '/apps/website-builder' }) }));
  expect(screen.getByRole('heading', { name: 'Create your Website Builder account' })).toBeInTheDocument();
  expect(screen.queryByLabelText('I am interested in')).not.toBeInTheDocument();
  expect(screen.queryByText('Not ready to create an account? Apply first')).not.toBeInTheDocument();
  const destination = 'https://www.elevateforhumanity.org/apps/website-builder';
  expectEveryLoginLink(destination);
  fireEvent.click(screen.getByRole('button', { name: 'Sign up with Google' }));
  await waitFor(() => expect(state.oauth).toHaveBeenCalled());
  expectCallback(state.oauth.mock.calls[0][0].options.redirectTo, destination);
  for (const [label, value] of [['First Name', 'Test'], ['Last Name', 'Customer'], ['Email Address', 'builder@fixture.test'], ['Password', 'lantern-river-meadow'], ['Confirm Password', 'lantern-river-meadow']]) {
    fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } });
  }
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.submit(screen.getByRole('button', { name: 'Create Account', exact: true }).closest('form')!);
  await screen.findByText('Account Created!');
  const request = state.signUp.mock.calls[0][0];
  expect(request.options.data.requested_role).toBe('community');
  expect(request.options.data).not.toHaveProperty('role');
  expectCallback(request.options.emailRedirectTo, destination);
  expectEveryLoginLink(destination);
  fireEvent.click(screen.getByRole('button', { name: 'Resend verification email' }));
  await screen.findByText('Email resent ✓');
  expectCallback(state.resend.mock.calls[0][0].options.emailRedirectTo, destination);
});

it.each(['next', 'redirect'])('keeps the server-validated provider return when search context is absent (%s)', async parameter => {
  const destination = 'https://www.elevateforhumanity.org/sites/2exclusive-platinum-cleaning/provider';
  state.params = new URLSearchParams();
  render(await SignupPage({ searchParams: Promise.resolve({ [parameter]: destination }) }));
  expectEveryLoginLink(destination);
  fireEvent.click(screen.getByRole('button', { name: 'Sign up with Google' }));
  await waitFor(() => expect(state.oauth).toHaveBeenCalled());
  expectCallback(state.oauth.mock.calls[0][0].options.redirectTo, destination);
  fillAndSubmit('community');
  await screen.findByText('Account Created!');
  expectCallback(state.signUp.mock.calls[0][0].options.emailRedirectTo, destination);
  expectEveryLoginLink(destination);
  fireEvent.click(screen.getByRole('button', { name: 'Resend verification email' }));
  await screen.findByText('Email resent ✓');
  expectCallback(state.resend.mock.calls[0][0].options.emailRedirectTo, destination);
});

it('rejects an unsafe server return when the search context is absent', async () => {
  state.params = new URLSearchParams();
  render(await SignupPage({ searchParams: Promise.resolve({ next: 'https://untrusted.invalid/provider' }) }));
  expectEveryLoginLink('/lms/dashboard');
});
