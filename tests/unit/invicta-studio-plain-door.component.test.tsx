// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InvictaStudioApp } from '@/apps/marketing/app/apps/invicta/studio/InvictaStudioApp';
import { invictaStudioDoor } from '@/lib/invicta/studio-door';

/**
 * Studio PLAIN DOOR (owner's screen critique, Dec 28, 2026).
 *
 * The Jobs page was the connected-workspace lane's intake form —
 * Model dropdown, "Auto-detect from my repository," Intensity
 * pickers, and a "Limited owned-source candidate (staging only)"
 * block demanding a source file path and a 40-character Git commit
 * SHA — standing in a trial customer's face. These tests pin the
 * root fix: the surface is scoped by customer kind. A customer with
 * no connected GitHub+Supabase workspace gets the plain door (the
 * goal box in plain words, the repo-lane blocks absent — not
 * collapsed, not greyed); a customer who connected both accounts
 * keeps the full form exactly as it was.
 */

const ACCESS = {
  allowed: true,
  isAdmin: false,
  plan: 'trial',
  status: 'trial',
  reason: null,
  upgradeUrl: null,
};

const SUBSCRIPTION = {
  status: 'trial',
  plan: 'trial',
  trialEndsAt: '2027-01-11T19:50:33.000Z',
  currentPeriodEnd: null,
};

const CONNECTED_WORKSPACE = {
  status: 'ready',
  ready: true,
  githubConnected: true,
  githubRepoFullName: 'owner/repo',
  githubRepoUrl: 'https://github.com/owner/repo',
  supabaseConnected: true,
  supabaseProjectRef: 'abcdefghijklmnopqrst',
  supabaseProjectName: 'Owner Project',
  lastError: null,
  updatedAt: '2026-12-28T00:00:00.000Z',
};

function jsonResponse(body: unknown, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response);
}

function mockFetch(workspace: unknown, onPost?: (body: Record<string, unknown>) => void) {
  return vi.fn((url: string, init?: { method?: string; body?: string }) => {
    if (url === '/api/apps/invicta/jobs' && init?.method === 'POST') {
      onPost?.(JSON.parse(init.body ?? '{}') as Record<string, unknown>);
      return jsonResponse({}, 201);
    }
    if (url.startsWith('/api/apps/invicta/jobs')) {
      return jsonResponse({
        jobs: [],
        candidateEnabled: true,
        creditBalance: 25,
        access: ACCESS,
        preferences: null,
        sessions: null,
      });
    }
    if (url.startsWith('/api/apps/invicta/account')) {
      return jsonResponse({
        creditBalance: 25,
        workCreditBalance: 5,
        takeAway: { allowed: false, plan: 'trial', status: 'trial', reason: null, upgradeUrl: '/store/apps/invicta' },
        creditAlerts: [],
        replenish: null,
        grade: null,
        workspace,
        creditLedger: [],
        connections: [],
        billingUrl: '/store/account/billing',
        planUrl: '/store/apps/invicta',
        preferences: null,
      });
    }
    return jsonResponse({});
  });
}

async function renderStudio(workspace: unknown, onPost?: (body: Record<string, unknown>) => void) {
  vi.stubGlobal('fetch', mockFetch(workspace, onPost));
  render(<InvictaStudioApp userEmail="customer@example.com" access={ACCESS} subscription={SUBSCRIPTION} />);
  await act(async () => {});
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('invictaStudioDoor — the customer-kind predicate', () => {
  it('is the plain door until both accounts are connected', () => {
    expect(invictaStudioDoor(null)).toBe('plain');
    expect(invictaStudioDoor(undefined)).toBe('plain');
    expect(invictaStudioDoor({})).toBe('plain');
    expect(invictaStudioDoor({ githubConnected: false, supabaseConnected: false })).toBe('plain');
    expect(invictaStudioDoor({ githubConnected: true, supabaseConnected: false })).toBe('plain');
    expect(invictaStudioDoor({ githubConnected: false, supabaseConnected: true })).toBe('plain');
    expect(invictaStudioDoor({ githubConnected: null, supabaseConnected: true })).toBe('plain');
  });

  it('is the full door only when GitHub AND Supabase are both connected', () => {
    expect(invictaStudioDoor({ githubConnected: true, supabaseConnected: true })).toBe('full');
    expect(
      invictaStudioDoor({ githubConnected: true, supabaseConnected: true, ready: false }),
    ).toBe('full');
  });
});

describe('the plain door — a trial customer with no connected workspace', () => {
  it('leads with the goal box in plain words', async () => {
    await renderStudio(null);
    expect(screen.getByRole('heading', { name: 'Tell Invicta what to build' })).toBeTruthy();
    expect(screen.getByText(/Say it in your own words/)).toBeTruthy();
    expect(screen.getByText('Build something')).toBeTruthy();
    expect(screen.getByText(/2 credits a job/)).toBeTruthy();
    expect(screen.getByText(/5 work credits a job/)).toBeTruthy();
    // The goal box itself is present with its plain example.
    expect(
      screen.getByPlaceholderText(/Build a landing page for my spring promotion/),
    ).toBeTruthy();
  });

  it('the repo-lane machinery does not render at all', async () => {
    await renderStudio(null);
    expect(screen.queryByText('Limited owned-source candidate (staging only)')).toBeNull();
    expect(screen.queryByLabelText('Existing source file path')).toBeNull();
    expect(screen.queryByLabelText('Verified base commit SHA')).toBeNull();
    expect(screen.queryByLabelText('Model')).toBeNull();
    expect(screen.queryByLabelText('Environment')).toBeNull();
    expect(screen.queryByText('Intensity')).toBeNull();
    expect(screen.queryByText('Auto-detect from my repository')).toBeNull();
    expect(screen.queryByRole('button', { name: /Verify my workspace/ })).toBeNull();
    expect(screen.queryByText('Studio build / repair')).toBeNull();
  });

  it('no developer vocabulary anywhere in the job-directing surface', async () => {
    await renderStudio(null);
    const section = document.getElementById('direct-a-job');
    expect(section).toBeTruthy();
    const text = section!.textContent ?? '';
    expect(text).not.toMatch(/ledger/i);
    expect(text).not.toMatch(/repository/i);
    expect(text).not.toMatch(/staging/i);
    expect(text).not.toMatch(/\bSHA\b/);
    // The page header speaks plainly too.
    expect(screen.getByText(/every job you start, and everything it makes/)).toBeTruthy();
    expect(screen.queryByText(/full ledger here/)).toBeNull();
    expect(screen.queryByText(/longer jobs cost more/)).toBeNull();
  });

  it('a job directed at the plain door posts a plain goal — no candidate fields, no pickers', async () => {
    const posted: Array<Record<string, unknown>> = [];
    await renderStudio(null, (body) => posted.push(body));
    const goalBox = screen.getByPlaceholderText(/Build a landing page for my spring promotion/);
    fireEvent.change(goalBox, { target: { value: 'Build a page for my bakery' } });
    const submit = screen.getByRole('button', { name: /Start the build — 2 credits/ });
    await act(async () => {
      fireEvent.click(submit);
    });
    expect(posted).toHaveLength(1);
    expect(posted[0].goal).toBe('Build a page for my bakery');
    expect(posted[0].kind).toBe('studio');
    expect(posted[0]).not.toHaveProperty('candidatePath');
    expect(posted[0]).not.toHaveProperty('candidateBaseSha');
    // The notice shows on screen (and is mirrored by the voice readout).
    expect(screen.getAllByText('Your job is running — watch it build below.').length).toBeGreaterThan(0);
  });
});

describe('the full door — a customer who connected both accounts', () => {
  it('keeps the complete intake form exactly as it was', async () => {
    await renderStudio(CONNECTED_WORKSPACE);
    expect(screen.getByRole('heading', { name: 'Direct a job' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Tell Invicta what to build' })).toBeNull();
    expect(screen.getByText('Studio build / repair')).toBeTruthy();
    expect(screen.getByLabelText('Model')).toBeTruthy();
    expect(screen.getByLabelText('Environment')).toBeTruthy();
    expect(screen.getByText('Auto-detect from my repository')).toBeTruthy();
    expect(screen.getByText('Intensity')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Verify my workspace (free, read-only)' })).toBeTruthy();
    // The owned-source candidate lane is intact, fields and all.
    expect(screen.getByText('Limited owned-source candidate (staging only)')).toBeTruthy();
    expect(screen.getByLabelText('Existing source file path')).toBeTruthy();
    expect(screen.getByLabelText('Verified base commit SHA')).toBeTruthy();
    const section = document.getElementById('direct-a-job');
    expect(within(section!).getByText(/keeps a full step-and-event ledger/)).toBeTruthy();
  });
});

describe('source pins — the scoping cannot silently regress', () => {
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');

  it('the Studio surface decides its door from the account workspace connections', () => {
    const studio = read('apps/marketing/app/apps/invicta/studio/InvictaStudioApp.tsx');
    expect(studio).toContain("from '@/lib/invicta/studio-door'");
    expect(studio).toContain('invictaStudioDoor(account?.workspace ?? null)');
  });

  it('the repo-lane blocks sit inside the full-door branch only', () => {
    const studio = read('apps/marketing/app/apps/invicta/studio/InvictaStudioApp.tsx');
    const wrapOpen = studio.indexOf('{!plainDoor && (<>');
    const candidate = studio.indexOf('Limited owned-source candidate (staging only)');
    const model = studio.indexOf('id="invicta-model"');
    const environment = studio.indexOf('id="invicta-environment"');
    const wrapClose = studio.indexOf('</>)}', candidate);
    expect(wrapOpen).toBeGreaterThan(-1);
    expect(model).toBeGreaterThan(wrapOpen);
    expect(environment).toBeGreaterThan(wrapOpen);
    expect(candidate).toBeGreaterThan(wrapOpen);
    expect(wrapClose).toBeGreaterThan(candidate);
    expect(model).toBeLessThan(wrapClose);
    expect(environment).toBeLessThan(wrapClose);
  });
});
