import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import SettingsClient from '@/apps/admin/app/studio/settings/SettingsClient';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function load(health: unknown, status = 200) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      String(url).endsWith('/services')
        ? Response.json({ services: [] })
        : Response.json(health, { status }),
    ),
  );
  render(<SettingsClient />);
}
async function row(name: string) {
  return (await screen.findByText(name)).parentElement!.parentElement!.parentElement!;
}
it('shows configured independently from model and repository probe timeouts', async () => {
  load({
    probes: {
      credentials: { status: 'completed' },
      ai: { status: 'timed_out' },
      github: { status: 'timed_out' },
    },
    hasXAI: true,
    hasGroq: false,
    hasGitHub: true,
    githubTokenValid: false,
    execution: { status: 'verification-incomplete', ready: false },
  });
  expect(await row('Grok / xAI')).toHaveTextContent('configured');
  expect(await row('Groq')).toHaveTextContent('unconfigured');
  expect(await row('GitHub repository')).toHaveTextContent('A GitHub credential was found');
  expect(await row('Admin-native execution')).toHaveTextContent('unverified');
});
it('does not turn incomplete or absent evidence in an earlier response into a missing key', async () => {
  load({
    probes: { ai: { status: 'timed_out' }, github: { status: 'unavailable' } },
    hasXAI: false,
    hasGitHub: false,
  });
  expect(await row('Grok / xAI')).toHaveTextContent('unverified');
  expect(await row('GitHub repository')).toHaveTextContent('unverified');
  expect(screen.queryByText(/key missing/i)).not.toBeInTheDocument();
});
it('handles denied access without reporting provider configuration or emitting raw server errors', async () => {
  load({ error: 'private backend details' }, 403);
  expect(await row('Grok / xAI')).toHaveTextContent('unverified');
  expect(await row('GitHub repository')).toHaveTextContent('unverified');
  expect(screen.queryByText(/private backend details/)).not.toBeInTheDocument();
});

it.each(['GITHUB_APP_CONFIGURATION_INVALID', 'GITHUB_APP_PRIVATE_KEY_INVALID', 'GITHUB_TOKEN_REJECTED'])('marks definitive credential errors as degraded (%s)', async code => {
  load({ probes: { github: { status: 'completed' } }, githubTokenValid: false, githubAuthError: code,
    execution: { ready: false, status: 'missing-prerequisites' } });
  expect(await row('GitHub repository')).toHaveTextContent('degraded');
  expect(await row('Admin-native execution')).toHaveTextContent('degraded');
});
