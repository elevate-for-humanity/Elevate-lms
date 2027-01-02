// @vitest-environment node
import { describe, expect, it, vi, afterEach } from 'vitest';

/**
 * Invicta browser frame recording proofs (Dec 24, 2026).
 *
 * Elizabeth's direction: a customer's browser job must be WATCHABLE —
 * frames recorded from the job's own browser session, kept in the
 * job's own library, viewable live and replayable after. The browser
 * service already captured frames for its MJPEG stream; this build
 * records them (services/studio-browser/frame-recorder.mjs) and the
 * browser agent syncs them into the run's record.
 *
 * These tests pin the app-tier half against the real record shapes:
 *   1. sampleFrameEntries — the even sampling that bounds a run's
 *      library while keeping the first and last frames.
 *   2. syncBrowserFramesToRun — manifest → storage bytes +
 *      studio_run_artifacts rows, deduped across syncs, and
 *      best-effort (a dead worker never throws into the job).
 *   3. The customer feed — recorded frames surface as owner-only
 *      signed URLs; another customer's run returns null (404 at the
 *      route) and a run without frame artifacts returns no frames.
 */

import {
  MAX_SYNCED_FRAMES_PER_RUN,
  sampleFrameEntries,
  syncBrowserFramesToRun,
} from '@/lib/devstudio/browser-frame-recording';
import { getInvictaLiveFeed } from '@/lib/invicta/live-feed';

// ─── 1. Sampling ────────────────────────────────────────────────────

const frame = (id: string, seconds: number) => ({
  id,
  capturedAt: new Date(Date.UTC(2026, 11, 24, 22, 0, seconds)).toISOString(),
  size: 1000 + seconds,
});

describe('sampleFrameEntries', () => {
  it('returns everything, in capture order, at or under the bound', () => {
    const entries = [frame('c', 2), frame('a', 0), frame('b', 1)];
    expect(sampleFrameEntries(entries, 10).map((entry) => entry.id)).toEqual(['a', 'b', 'c']);
  });

  it('samples evenly, keeping the first and last frames', () => {
    const entries = Array.from({ length: 11 }, (_, i) => frame(`f${i}`, i));
    const sampled = sampleFrameEntries(entries, 3);
    expect(sampled.map((entry) => entry.id)).toEqual(['f0', 'f5', 'f10']);
  });

  it('never exceeds the run bound on a long recording', () => {
    const entries = Array.from({ length: 5000 }, (_, i) => frame(`f${i}`, i % 60 + i));
    const sampled = sampleFrameEntries(entries);
    expect(sampled.length).toBe(MAX_SYNCED_FRAMES_PER_RUN);
    expect(sampled[0].id).toBe(entries[0].id);
  });
});

// ─── 2. Sync ────────────────────────────────────────────────────────

type Row = Record<string, any>;

function syncDb(artifactRows: Row[]) {
  const inserted: Row[] = [];
  const uploads: Array<{ path: string; contentType?: string }> = [];
  const events: Row[] = [];
  const db = {
    from: (table: string) => {
      if (table === 'studio_run_artifacts') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                limit: async () => ({ data: artifactRows, error: null }),
              }),
            }),
          }),
          insert: async (row: Row) => {
            inserted.push(row);
            artifactRows.push(row);
            return { error: null };
          },
        };
      }
      if (table === 'studio_run_events') {
        return {
          insert: async (row: Row) => {
            events.push(row);
            return { error: null };
          },
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
    storage: {
      from: () => ({
        upload: async (path: string, _bytes: unknown, options?: { contentType?: string }) => {
          uploads.push({ path, contentType: options?.contentType });
          return { error: null };
        },
      }),
    },
  };
  return { db: db as never, inserted, uploads, events };
}

function stubWorker(frames: Array<{ id: string; at: string }>) {
  const fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith('/recording') && !url.includes('?frame=')) {
      return {
        ok: true,
        json: async () => ({
          recording: true,
          available: true,
          framesRecorded: frames.length,
          frames: frames.map((entry) => ({
            id: entry.id,
            fileName: `${entry.id}.jpg`,
            size: 42,
            contentType: 'image/jpeg',
            createdAt: entry.at,
          })),
        }),
      };
    }
    if (url.includes('?frame=')) {
      return { ok: true, arrayBuffer: async () => new TextEncoder().encode('jpeg').buffer };
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const SYNC_INPUT = {
  workerUrl: 'https://browser.internal',
  sessionId: 'session-1',
  sessionToken: 'token-1',
  runId: 'run-1',
  userId: 'customer-1',
};

describe('syncBrowserFramesToRun', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('persists manifest frames as storage bytes + browser_frame artifacts', async () => {
    stubWorker([
      { id: 'frame-a', at: '2026-12-24T22:00:00.000Z' },
      { id: 'frame-b', at: '2026-12-24T22:00:01.000Z' },
    ]);
    const { db, inserted, uploads, events } = syncDb([]);
    const result = await syncBrowserFramesToRun(db, SYNC_INPUT);
    expect(result).toEqual({ available: true, recorded: 2, alreadyRecorded: 0, reported: 2 });
    expect(uploads.map((upload) => upload.path)).toEqual([
      'invicta/browser-frames/customer-1/run-1/frame-a.jpg',
      'invicta/browser-frames/customer-1/run-1/frame-b.jpg',
    ]);
    expect(inserted).toHaveLength(2);
    expect(inserted[0]).toMatchObject({
      run_id: 'run-1',
      artifact_type: 'browser_frame',
      status: 'generated',
      uri: 'invicta/browser-frames/customer-1/run-1/frame-a.jpg',
      metadata: { frame_id: 'frame-a', session_id: 'session-1', captured_at: '2026-12-24T22:00:00.000Z' },
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event_type: 'browser.frames.recorded', run_id: 'run-1' });
  });

  it('dedupes across syncs: a second sync records only new frames', async () => {
    stubWorker([
      { id: 'frame-a', at: '2026-12-24T22:00:00.000Z' },
      { id: 'frame-b', at: '2026-12-24T22:00:01.000Z' },
    ]);
    const { db, inserted } = syncDb([]);
    const first = await syncBrowserFramesToRun(db, SYNC_INPUT);
    expect(first.recorded).toBe(2);
    const second = await syncBrowserFramesToRun(db, SYNC_INPUT);
    expect(second).toEqual({ available: true, recorded: 0, alreadyRecorded: 2, reported: 2 });
    expect(inserted).toHaveLength(2);
  });

  it('never throws when the worker is gone (session ended, 404)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    const { db } = syncDb([]);
    const result = await syncBrowserFramesToRun(db, SYNC_INPUT);
    expect(result.available).toBe(false);
    expect(result.recorded).toBe(0);
  });
});

// ─── 3. Feed shaping + isolation ────────────────────────────────────

type FeedRow = Record<string, any>;

class FeedQuery {
  private filters: Array<(row: FeedRow) => boolean> = [];
  private orderSpec: { column: string; ascending: boolean } | null = null;
  private limitCount: number | null = null;
  private single = false;
  constructor(private rows: FeedRow[]) {}
  select() { return this; }
  or(filter: string) {
    // The same-owner PARIS and other non-Invicta rows remain visible in the
    // fake database; simulate the exact PostgREST scope predicate.
    expect(filter).toBe('context->>invicta_execution_kind.in.(workspace_inspection,candidate_patch,browser_job,general_job,platform_job),context->invicta_waiting->>reason.eq.workspace_connection');
    this.filters.push((row) =>
      ['workspace_inspection','candidate_patch','browser_job','general_job','platform_job'].includes(row.context?.invicta_execution_kind) ||
      row.context?.invicta_waiting?.reason === 'workspace_connection');
    return this;
  }
  eq(column: string, value: unknown) {
    this.filters.push((row) => row[column] === value);
    return this;
  }
  gt(column: string, value: unknown) {
    this.filters.push((row) => row[column] > (value as never));
    return this;
  }
  order(column: string, options?: { ascending?: boolean }) {
    this.orderSpec = { column, ascending: options?.ascending !== false };
    return this;
  }
  limit(count: number) { this.limitCount = count; return this; }
  maybeSingle() { this.single = true; return this; }
  async then<TResult1 = { data: unknown; error: null }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    let rows = this.rows.filter((row) => this.filters.every((pass) => pass(row)));
    if (this.orderSpec) {
      const { column, ascending } = this.orderSpec;
      rows = [...rows].sort((a, b) => {
        const cmp = a[column] < b[column] ? -1 : a[column] > b[column] ? 1 : 0;
        return ascending ? cmp : -cmp;
      });
    }
    if (this.limitCount !== null) rows = rows.slice(0, this.limitCount);
    const data = this.single ? (rows[0] ?? null) : rows;
    return Promise.resolve({ data, error: null }).then(onfulfilled, onrejected);
  }
}

function feedDb(tables: Record<string, FeedRow[]>) {
  return {
    from: (table: string) => new FeedQuery(tables[table] ?? []),
    storage: {
      from: () => ({
        createSignedUrls: async (paths: string[]) => ({
          data: paths.map((path) => ({ path, signedUrl: `https://signed.example/${path}?token=x` })),
          error: null,
        }),
      }),
    },
  } as never;
}

function browserTables(withFrames: boolean): Record<string, FeedRow[]> {
  return {
    studio_runs: [{
      id: 'run-1', user_id: 'customer-1', context: {invicta_execution_kind:'candidate_patch'}, goal: 'Download my supplier invoices',
      status: 'executing', preview_url: null, active_step_id: 'step-1',
      started_at: '2026-12-24T22:00:00.000Z', completed_at: null,
      created_at: '2026-12-24T22:00:00.000Z', updated_at: '2026-12-24T22:01:00.000Z',
    }],
    studio_run_steps: [{
      id: 'step-1', run_id: 'run-1', ordinal: 0, name: 'Run the browser task',
      specialist: 'PARIS', tool_name: null, status: 'running', required: true,
      output: {}, error: null, attempts: 1, max_attempts: 3,
      started_at: '2026-12-24T22:00:30.000Z', completed_at: null,
    }],
    studio_run_events: [
      { id: 11, run_id: 'run-1', step_id: null, event_type: 'invicta.job.submitted', level: 'info', message: 'Browser task submitted', payload: { job_kind: 'browser' }, created_at: '2026-12-24T22:00:00.000Z' },
    ],
    studio_run_artifacts: withFrames
      ? [
          {
            id: 'artifact-2', run_id: 'run-1', step_id: 'step-1', artifact_type: 'browser_frame',
            name: 'Browser frame 2', uri: 'invicta/browser-frames/customer-1/run-1/frame-b.jpg',
            status: 'generated', created_at: '2026-12-24T22:00:05.000Z',
            metadata: { frame_id: 'frame-b', captured_at: '2026-12-24T22:00:04.000Z' },
          },
          {
            id: 'artifact-1', run_id: 'run-1', step_id: 'step-1', artifact_type: 'browser_frame',
            name: 'Browser frame 1', uri: 'invicta/browser-frames/customer-1/run-1/frame-a.jpg',
            status: 'generated', created_at: '2026-12-24T22:00:03.000Z',
            metadata: { frame_id: 'frame-a', captured_at: '2026-12-24T22:00:02.000Z' },
          },
        ]
      : [],
    ai_tasks: [{
      id: 'btask-1', studio_run_id: 'run-1', requested_by: 'customer-1',
      tool_name: 'browser.execute', status: 'running', error_message: null,
      result_json: { ok: true, status: 'running', steps: [], history: [] },
      tool_output: null,
      created_at: '2026-12-24T22:00:30.000Z', updated_at: '2026-12-24T22:01:00.000Z',
    }],
    ai_task_logs: [],
  };
}

describe('getInvictaLiveFeed browser frames', () => {
  it('serves the run owner their recorded frames as signed URLs, in capture order', async () => {
    const feed = await getInvictaLiveFeed(feedDb(browserTables(true)), 'customer-1', 'run-1', 0);
    expect(feed?.kind).toBe('browser');
    expect(feed?.browserFrames).toEqual([
      {
        id: 'artifact-1',
        capturedAt: '2026-12-24T22:00:02.000Z',
        url: 'https://signed.example/invicta/browser-frames/customer-1/run-1/frame-a.jpg?token=x',
      },
      {
        id: 'artifact-2',
        capturedAt: '2026-12-24T22:00:04.000Z',
        url: 'https://signed.example/invicta/browser-frames/customer-1/run-1/frame-b.jpg?token=x',
      },
    ]);
  });

  it("returns null for another customer — no frames, no feed (404 at the route)", async () => {
    const feed = await getInvictaLiveFeed(feedDb(browserTables(true)), 'customer-2', 'run-1', 0);
    expect(feed).toBeNull();
  });

  it('returns an empty frame list before the first frames land', async () => {
    const feed = await getInvictaLiveFeed(feedDb(browserTables(false)), 'customer-1', 'run-1', 0);
    expect(feed?.browserFrames).toEqual([]);
  });
});
