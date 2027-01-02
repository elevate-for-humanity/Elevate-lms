// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InvictaReplayView } from '@/apps/marketing/components/invicta/InvictaReplayView';
import type { ReplayFeedData } from '@/lib/invicta/replay';

/**
 * Studio REPLAY component walk (Dec 28, 2026): the two panes render
 * with plain-words labels; the demonstration advances one stage at a
 * time on its pacing clock (never all at once); skipping lands on
 * the real finished page; and the hands-on moment — the customer
 * types a headline and watches their own page change — works on the
 * try-it copy.
 *
 * Extended the same night for the live customer-path walk's two
 * replay defects: (A) the right pane never assembled during a run,
 * and the skip control announced a finished job while the job was
 * still planning. The skip is now a bounded fast-forward (through
 * ready stages only), the pane assembles from the job's real files
 * as their stages land, and the finished page's preview URL is
 * resolved through the primary/backup probe — stubbed here per
 * test, because the probe is a real network fetch in production.
 */

const INDEX_HTML =
  '<!doctype html><html><head><title>Bakery</title><link rel="stylesheet" href="style.css"></head>' +
  '<body><h1>Fresh Bread Daily</h1><p>Warm loaves and coffee.</p></body></html>';

const FEED: ReplayFeedData = {
  run: {
    id: 'run-p1',
    goal: 'Build a one-page site for my bakery',
    status: 'completed',
    previewUrl: '/api/apps/invicta/jobs/run-p1/preview',
    createdAt: '2026-12-28T10:00:00.000Z',
    completedAt: '2026-12-28T10:01:00.000Z',
  },
  kind: 'studio',
  lane: 'platform',
  staged: true,
  previewFile: 'index.html',
  failure: null,
  terminal: true,
  steps: [],
  files: [
    { path: 'index.html', label: 'The page itself — its words and layout', content: INDEX_HTML, contentTruncated: false, state: 'verified' },
    { path: 'style.css', label: 'The colors and styling', content: 'h1 { color: #7c2d12; }', contentTruncated: false, state: 'verified' },
  ],
};

/** The finished-page frame resolves its URL by probing the
 * primary preview route (PreviewFrame). Stub that probe: `ok`
 * answers like a healthy primary; `down` refuses like an outage,
 * which must resolve to the identical backup route on the LMS
 * service — the customer-invisible fallback. */
function stubPreviewProbe(mode: 'ok' | 'down') {
  if (mode === 'ok') {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, body: { cancel: async () => undefined } })),
    );
  } else {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('connection refused');
      }),
    );
  }
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('InvictaReplayView', () => {
  it('shows both panes in plain words and lands stages one at a time', async () => {
    vi.useFakeTimers();
    stubPreviewProbe('ok');
    render(<InvictaReplayView runId="run-p1" feedFetcher={async () => FEED} />);
    await act(async () => {});
    expect(screen.getByText('The coding — written as you watch')).toBeTruthy();
    expect(screen.getByText('Your page — building on the right')).toBeTruthy();
    // The demonstration opens on what the customer asked for.
    expect(screen.getByText('What you asked for')).toBeTruthy();
    // The finished page is NOT shown yet — stages land one at a time.
    expect(screen.queryByTitle('Your finished page')).toBeNull();

    // Let the goal stage land (typing + dwell), the plan stage follows.
    await act(async () => {
      vi.advanceTimersByTime(2200);
    });
    expect(screen.getAllByText('The plan').length).toBeGreaterThan(0);

    // Skip ahead: the real finished page, served by the preview route.
    fireEvent.click(screen.getByRole('button', { name: 'Skip to the finished page' }));
    const frame = screen.getByTitle('Your finished page') as HTMLIFrameElement;
    expect(frame.getAttribute('src')).toBe('/api/apps/invicta/jobs/run-p1/preview');
    expect(screen.getByRole('link', { name: 'Open your page' })).toBeTruthy();
  });

  it('hands-on: typing a headline changes the page on the right', async () => {
    vi.useFakeTimers();
    stubPreviewProbe('ok');
    render(<InvictaReplayView runId="run-p1" feedFetcher={async () => FEED} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Skip to the finished page' }));

    expect(screen.getByText('Your turn — try a change yourself')).toBeTruthy();
    const input = screen.getByPlaceholderText('Fresh Bread Daily');
    fireEvent.change(input, { target: { value: "Maria's Fresh Bakery" } });

    const tryFrame = screen.getByTitle('Your page with your try-it changes') as HTMLIFrameElement;
    expect(tryFrame.getAttribute('srcdoc')).toContain("Maria's Fresh Bakery");
    // Plainly a try-it copy; the finished page itself is untouched.
    expect(screen.getByText(/changing a try-it copy/)).toBeTruthy();
  });

  it('primary preview route down: the finished frame quietly uses the backup route', async () => {
    vi.useFakeTimers();
    stubPreviewProbe('down');
    render(<InvictaReplayView runId="run-p1" feedFetcher={async () => FEED} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Skip to the finished page' }));
    await act(async () => {});
    const frame = screen.getByTitle('Your finished page') as HTMLIFrameElement;
    expect(frame.getAttribute('src')).toBe(
      'https://app.elevateforhumanity.org/api/apps/invicta/jobs/run-p1/preview',
    );
  });

  it('skip while the job is still planning never claims a finished page', async () => {
    vi.useFakeTimers();
    const PLANNING_FEED: ReplayFeedData = {
      run: {
        id: 'run-p2',
        goal: 'Build a one-page site for my bakery',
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
      steps: [
        { id: 's1', ordinal: 0, name: 'Plan the build', status: 'running' },
        { id: 's2', ordinal: 1, name: 'Write the page', status: 'pending' },
        { id: 's3', ordinal: 2, name: 'Check the work', status: 'pending' },
      ],
      files: [],
    };
    render(<InvictaReplayView runId="run-p2" feedFetcher={async () => PLANNING_FEED} />);
    await act(async () => {});

    // The finished page does not exist yet, so the control cannot
    // promise it — it offers a bounded skip ahead instead.
    expect(screen.queryByRole('button', { name: 'Skip to the finished page' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Skip ahead' }));
    await act(async () => {});

    // No false completion: no finished announcement, no finished
    // frame, and the result step is not marked done.
    expect(screen.queryByText(/Your job is finished/)).toBeNull();
    expect(screen.queryByTitle('Your finished page')).toBeNull();
    const stepsList = screen.getByLabelText('Steps of the build');
    const resultPill = Array.from(stepsList.querySelectorAll('li')).find((li) =>
      (li.textContent ?? '').includes('Your finished page'),
    );
    expect(resultPill).toBeTruthy();
    expect(resultPill!.textContent).toContain('○');
    expect(resultPill!.textContent).not.toContain('✓');
    // What the skip DID land on is the truth: the plan stage, still
    // being worked, with nothing on the right to show yet.
    expect(
      screen.getByText('The crew is planning your job — deciding what parts your page needs.'),
    ).toBeTruthy();
    expect(screen.getByText(/Nothing to show yet/)).toBeTruthy();
  });

  it('mid-build: the right pane assembles from the files that have landed', async () => {
    vi.useFakeTimers();
    const WRITTEN_FEED: ReplayFeedData = {
      run: {
        id: 'run-p3',
        goal: 'Bakery page',
        status: 'running',
        previewUrl: null,
        createdAt: '2026-12-28T10:00:00.000Z',
        completedAt: null,
      },
      kind: 'studio',
      lane: 'platform',
      staged: false,
      previewFile: 'index.html',
      failure: null,
      terminal: false,
      steps: [],
      files: [
        { path: 'index.html', label: 'The page itself — its words and layout', content: INDEX_HTML, contentTruncated: false, state: 'written' },
        { path: 'style.css', label: 'The colors and styling', content: 'h1 { color: #7c2d12; }', contentTruncated: false, state: 'written' },
      ],
    };
    render(<InvictaReplayView runId="run-p3" feedFetcher={async () => WRITTEN_FEED} />);
    await act(async () => {});
    // Goal types + lands, plan lands, the first file's stage lands —
    // the pane must now show the page taking shape from real content.
    for (let i = 0; i < 9; i += 1) {
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
    }
    const building = screen.getByTitle('Your page, building') as HTMLIFrameElement;
    expect(building.getAttribute('srcdoc')).toContain('Fresh Bread Daily');
    // Still running: no finished-page claim anywhere.
    expect(screen.queryByTitle('Your finished page')).toBeNull();
    expect(screen.queryByText(/Your job is finished/)).toBeNull();
  });
});
