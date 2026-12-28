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

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('InvictaReplayView', () => {
  it('shows both panes in plain words and lands stages one at a time', async () => {
    vi.useFakeTimers();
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
});
