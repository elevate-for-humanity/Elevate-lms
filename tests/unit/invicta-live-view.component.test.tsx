// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  InvictaLiveView,
  type LiveFeed,
} from '@/apps/marketing/components/invicta/InvictaLiveView';

/**
 * Studio LIVE VIEW component proofs (Jan 1, 2027) — the dual-pane
 * build view the owner ordered: the job's page on the LEFT,
 * rendering live as the build writes it, and the build record on
 * the RIGHT (steps with the focus step's files open as a code
 * stream, then the ledger). Browser jobs show the frames their
 * own session recorded. Every state label is the feed's truth:
 * 'building' pages are labeled still-being-checked, and before
 * any files exist the pane says so instead of rendering a
 * placeholder.
 */

const BASE_FEED: LiveFeed = {
  run: { id: 'run-1', status: 'executing', preview_url: null },
  kind: 'studio',
  terminal: false,
  cursor: 0,
  steps: [
    {
      id: 'step-1',
      ordinal: 0,
      name: 'Write the files',
      specialist: null,
      tool_name: null,
      status: 'verified',
      attempts: 1,
      started_at: '2027-01-01T10:00:00.000Z',
      completed_at: '2027-01-01T10:01:00.000Z',
      work: {
        taskId: 'task-1',
        tool: null,
        evaluationStatus: 'PASS',
        evaluationReasons: [],
        summary: 'Wrote the page.',
        files: [{ path: 'index.html', content: '<h1>Fresh Bread Daily</h1>', contentTruncated: false }],
        outputExcerpt: null,
        observations: [],
        errorMessage: null,
      },
    },
  ],
  events: [],
  preview: { state: 'none', url: null },
  browser: null,
  browserLogs: [],
  browserFrames: [],
};

function renderFeed(feed: LiveFeed) {
  return render(
    <InvictaLiveView
      runId={feed.run.id}
      runStatus={feed.run.status}
      goal="Build a one-page site for my bakery"
      feedFetcher={async () => feed}
    />,
  );
}

afterEach(() => {
  cleanup();
});

describe('InvictaLiveView — the dual pane', () => {
  it('building: the preview pane renders the job page in an iframe, labeled still being checked', async () => {
    const { container } = renderFeed({
      ...BASE_FEED,
      preview: { state: 'building', url: '/api/apps/invicta/jobs/run-1/preview' },
    });
    expect(
      await screen.findByText('Live preview — your page as the job builds it; still being checked'),
    ).toBeTruthy();
    const iframe = container.querySelector('iframe');
    expect(iframe?.getAttribute('src')).toBe('/api/apps/invicta/jobs/run-1/preview');
    expect(iframe?.getAttribute('sandbox')).toBe('allow-scripts allow-modals allow-forms');
    // The build record rides on the right: the step and its verdict.
    expect(screen.getByText(/Write the files/)).toBeTruthy();
    expect(screen.getByText(/Checker verdict:/)).toBeTruthy();
  });

  it('building: the focus step files render OPEN as a code stream, not behind a disclosure', async () => {
    renderFeed({
      ...BASE_FEED,
      preview: { state: 'building', url: '/api/apps/invicta/jobs/run-1/preview' },
    });
    const content = await screen.findByText('<h1>Fresh Bread Daily</h1>');
    expect(content.closest('details')).toBeNull();
    expect(screen.getByText('index.html')).toBeTruthy();
  });

  it('staged: the pane label flips to the finished page', async () => {
    renderFeed({
      ...BASE_FEED,
      run: { id: 'run-1', status: 'completed', preview_url: '/api/apps/invicta/jobs/run-1/preview' },
      terminal: true,
      preview: { state: 'staged', url: '/api/apps/invicta/jobs/run-1/preview' },
    });
    expect(await screen.findByText('Your finished page')).toBeTruthy();
  });

  it('before any files exist: the pane waits honestly — no placeholder render, no iframe', async () => {
    const { container } = renderFeed({
      ...BASE_FEED,
      steps: [],
      preview: { state: 'none', url: null },
    });
    expect(
      await screen.findByText(/The build has not written its first files yet/),
    ).toBeTruthy();
    expect(container.querySelector('iframe')).toBeNull();
  });

  it('a finished codebase job: the pane says the work is in the build record, not a page', async () => {
    renderFeed({
      ...BASE_FEED,
      run: { id: 'run-1', status: 'completed', preview_url: null },
      terminal: true,
      steps: [
        {
          ...BASE_FEED.steps[0],
          work: { ...BASE_FEED.steps[0].work, files: [{ path: 'lib/a.ts', content: null, contentTruncated: false }] },
        },
      ],
      preview: { state: 'none', url: null },
    });
    expect(
      await screen.findByText(/This job's work is the files in the build record on the right/),
    ).toBeTruthy();
  });

  it('browser jobs: the recorded frames render as the visual, newest first', async () => {
    renderFeed({
      ...BASE_FEED,
      kind: 'browser',
      browserFrames: [
        { id: 'frame-1', capturedAt: '2027-01-01T10:00:30.000Z', url: 'https://signed.example/frame-1.png' },
        { id: 'frame-2', capturedAt: '2027-01-01T10:01:30.000Z', url: 'https://signed.example/frame-2.png' },
      ],
    });
    expect(await screen.findByText(/Recorded frames from this job's browser session/)).toBeTruthy();
    const main = screen.getByAltText(/Browser frame recorded at/);
    expect(main.getAttribute('src')).toBe('https://signed.example/frame-2.png');
  });
});
