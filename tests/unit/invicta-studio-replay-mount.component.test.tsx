// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InvictaStudioApp } from '@/apps/marketing/app/apps/invicta/studio/InvictaStudioApp';

/**
 * Studio REPLAY mount regression (Dec 28, 2026 customer-path walk,
 * Defect A1): the right pane of the replay never assembled — not
 * even after the job completed. Root: the job-detail effect
 * re-ran on every jobs-list poll (the list refreshes every 8s and
 * replaces the array), flipped the detail into its loading state,
 * and the render gate unmounted the whole detail subtree —
 * replay view included — resetting the demonstration to its first
 * stage on every poll, forever.
 *
 * This walk pins the fix at the level where it broke: open a
 * running job, let the replay presenter advance past the goal
 * stage, then let the jobs poll fire. The replay's stage state
 * must survive the refresh untouched.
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

const JOB = {
  id: 'run-w1',
  goal: 'Bakery page',
  kind: 'studio',
  status: 'running',
  preview_url: null,
  created_at: '2026-12-28T10:00:00.000Z',
  completed_at: null,
  steps: { total: 3, byStatus: { running: 1, pending: 2 }, completed: 0 },
};

const DETAIL_STEPS = [
  { id: 's1', ordinal: 0, name: 'Plan the build', specialist: null, status: 'running', attempts: 1, error: null },
  { id: 's2', ordinal: 1, name: 'Write the page', specialist: null, status: 'pending', attempts: 0, error: null },
  { id: 's3', ordinal: 2, name: 'Check the work', specialist: null, status: 'pending', attempts: 0, error: null },
];

const DETAIL = {
  run: { ...JOB, result: null, failure: null },
  kind: 'studio',
  browser: null,
  steps: DETAIL_STEPS,
  events: [],
  artifacts: [],
};

const REPLAY_FEED = {
  run: {
    id: 'run-w1',
    goal: 'Bakery page',
    status: 'running',
    previewUrl: null,
    createdAt: '2026-12-28T10:00:00.000Z',
    completedAt: null,
  },
  kind: 'studio',
  lane: 'platform',
  staged: false,
  previewFile: null,
  failure: null,
  terminal: false,
  steps: DETAIL_STEPS.map(({ id, ordinal, name, status }) => ({ id, ordinal, name, status })),
  files: [],
};

const ACCOUNT = {
  creditBalance: 25,
  workCreditBalance: 5,
  takeAway: { allowed: false, plan: 'trial', status: 'trial', reason: null, upgradeUrl: '/store/apps/invicta' },
  creditAlerts: [],
  replenish: null,
  grade: null,
  workspace: null,
  creditLedger: [],
  connections: [],
  billingUrl: '/store/account/billing',
  planUrl: '/store/apps/invicta',
  preferences: null,
};

function jsonResponse(body: unknown, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response);
}

function mockFetch() {
  return vi.fn((url: string, init?: { method?: string }) => {
    if (url === '/api/apps/invicta/jobs' && init?.method !== 'POST') {
      return jsonResponse({
        jobs: [JOB],
        candidateEnabled: false,
        creditBalance: 25,
        access: ACCESS,
        preferences: null,
        sessions: null,
      });
    }
    if (url === '/api/apps/invicta/jobs/run-w1/replay') return jsonResponse(REPLAY_FEED);
    if (url.startsWith('/api/apps/invicta/jobs/run-w1/live')) return jsonResponse({}, 500);
    if (url === '/api/apps/invicta/jobs/run-w1/review') return jsonResponse({ review: null });
    if (url === '/api/apps/invicta/jobs/run-w1') return jsonResponse(DETAIL);
    if (url.startsWith('/api/apps/invicta/account')) return jsonResponse(ACCOUNT);
    return jsonResponse({});
  });
}

function replayStepStates(): string[] {
  const list = screen.getByLabelText('Steps of the build');
  return Array.from(list.querySelectorAll('li')).map((li) => li.textContent ?? '');
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the replay view inside the Studio', () => {
  it('a jobs-list refresh does not restart the replay — the demonstration survives the poll', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', mockFetch());
    render(<InvictaStudioApp userEmail="customer@example.com" access={ACCESS} subscription={SUBSCRIPTION} />);
    await act(async () => {});

    // Open the running job; the replay mounts inside the detail.
    fireEvent.click(screen.getByRole('button', { name: /Bakery page/ }));
    await act(async () => {});
    expect(screen.getByText('Watch it build — the replay')).toBeTruthy();

    // Let the presenter advance: the goal types out and lands, and
    // the plan stage lands too — the presenter then parks there,
    // because the next stage's work does not exist yet (the job is
    // still planning). Landed stages read ✓; the unfinished stages
    // stay ○, the finished page unclaimed.
    for (let i = 0; i < 4; i += 1) {
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
    }
    const before = replayStepStates();
    expect(before[0]).toContain('✓'); // What you asked for — landed
    expect(before[1]).toContain('✓'); // The plan — landed, parked here
    expect(before[before.length - 1]).toContain('○'); // finished page — not claimed

    // The jobs list polls (8s) and the detail effect re-runs with
    // it. Before the fix this unmounted the replay and reset it to
    // the goal stage on every poll, so the right pane never
    // assembled — during the run or after it.
    await act(async () => {
      vi.advanceTimersByTime(9000);
    });
    await act(async () => {});

    // The demonstration is exactly where it was: same stages
    // landed, same stage parked on, nothing restarted.
    expect(replayStepStates()).toEqual(before);
    expect(screen.queryByText('Loading the replay…')).toBeNull();
    // The replay is still the same mounted view (within() scope
    // sanity: its heading is present exactly once).
    expect(within(document.body).getAllByText('Watch it build — the replay')).toHaveLength(1);
  });
});
