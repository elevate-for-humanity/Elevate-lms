// @vitest-environment node
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Studio REPLAY view proofs (Dec 28, 2026) — the two-pane
 * demonstration (coding left, page building right) and the
 * customer-path gaps it closes:
 *
 *   1. THE ROOT FIX: 'platform_job' belongs to the customer
 *      execution scope — chat-directed jobs (the platform-workspace
 *      lane) surface in run summaries (Jobs ledger + chat cards),
 *      the replay feed, and the Library, where before the shared
 *      filter silently excluded the whole lane.
 *   2. The replay feed joins the lane ledger's digests back to the
 *      files' real content from the job's own bucket folder,
 *      owner-scoped end to end.
 *   3. The demonstration stages derive in order, in plain words,
 *      and the pacing math lands each stage before the next begins.
 *   4. The blank-page gate: a staged page must verifiably contain
 *      rendered content — at the assessor level and at the
 *      executor's publish seam, where a blank delivery now fails
 *      INVICTA_PLATFORM_BLANK_DELIVERY instead of staging.
 *   5. The general lane's wiring (Dec 30, 2026): a general job's
 *      step outputs carry blob identities, never content — the
 *      lane never persists source — so the feed joins the lane
 *      ledger's file rows back to content through the preview
 *      route's verified blob read, and the right pane assembles
 *      progressively (page first, styling when it lands) instead
 *      of standing at "Nothing to show yet" until the end.
 */

vi.mock('@/lib/connections/service', () => ({
  getConnectionCredentialForUser: async () => ({
    token: 'fixture-token',
    externalAccountLogin: 'customer',
    externalAccountId: '1',
  }),
}));

import {
  INVICTA_CUSTOMER_EXECUTION_KINDS,
  INVICTA_CUSTOMER_RUN_FILTER,
} from '@/lib/invicta/customer-run-scope';
import { getRunSummaries, listInvictaLibrary } from '@/lib/invicta/hub';
import { getInvictaReplayFeed } from '@/lib/invicta/replay-feed';
import {
  assemblePreviewDocument,
  buildReplayStages,
  extractHeadline,
  friendlyFileLabel,
  replayFurthestReadyStageIndex,
  replayRevealedText,
  replayRevealedUnits,
  replayStageComplete,
  replayStageUnits,
  type ReplayFeedData,
} from '@/lib/invicta/replay';
import { assessStagedPage, unresolvedLocalReferences, visibleBodyText } from '@/lib/invicta/rendered-content';
import { invictaFailureFault } from '@/lib/invicta/failure-fault';
import {
  prepareCustomerPlatformJob,
  publishCustomerPlatformJob,
  type PlatformCheckpoint,
  type PlatformJob,
} from '@/lib/invicta/customer-platform-executor';

type Row = Record<string, any>;

class FakeQuery {
  private filters: Array<(row: Row) => boolean> = [];
  private orderSpec: { column: string; ascending: boolean } | null = null;
  private limitCount: number | null = null;
  private single = false;

  constructor(private rows: Row[]) {}

  select() {
    return this;
  }
  or(filter: string) {
    expect(filter).toBe(INVICTA_CUSTOMER_RUN_FILTER);
    this.filters.push(
      (row) =>
        (INVICTA_CUSTOMER_EXECUTION_KINDS as readonly string[]).includes(row.context?.invicta_execution_kind) ||
        row.context?.invicta_waiting?.reason === 'workspace_connection',
    );
    return this;
  }
  eq(column: string, value: unknown) {
    this.filters.push((row) => row[column] === value);
    return this;
  }
  in(column: string, values: unknown[]) {
    this.filters.push((row) => values.includes(row[column]));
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
  limit(count: number) {
    this.limitCount = count;
    return this;
  }
  maybeSingle() {
    this.single = true;
    return this;
  }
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

function fakeDb(tables: Record<string, Row[]>, bucket: Record<string, string> = {}) {
  return {
    from: (table: string) => new FakeQuery(tables[table] ?? []),
    storage: {
      from: () => ({
        download: async (path: string) =>
          path in bucket ? { data: { text: async () => bucket[path] }, error: null } : { data: null, error: null },
      }),
    },
  } as never;
}

const OWNER = 'customer-1';
const RUN_ID = 'run-p1';
const INDEX_HTML = [
  '<!doctype html>',
  '<html>',
  '<head>',
  "<title>Maria's Bakery</title>",
  '<link rel="stylesheet" href="style.css">',
  '</head>',
  '<body>',
  '<h1>Fresh Bread Daily</h1>',
  '<p>Warm loaves, cakes and coffee in Indianapolis.</p>',
  '<button>Order ahead</button>',
  '<script src="script.js"></script>',
  '</body>',
  '</html>',
].join('\n');
const STYLE_CSS = 'body { font-family: sans-serif; } h1 { color: #7c2d12; }';
const SCRIPT_JS = 'document.querySelector("button").addEventListener("click", () => alert("Order up"));';

const PLATFORM_RUN: Row = {
  id: RUN_ID,
  user_id: OWNER,
  context: { invicta_execution_kind: 'platform_job' },
  goal: 'Build a one-page site for my bakery',
  status: 'completed',
  preview_url: `/api/apps/invicta/jobs/${RUN_ID}/preview`,
  active_step_id: null,
  started_at: '2026-12-28T10:00:00.000Z',
  completed_at: '2026-12-28T10:01:00.000Z',
  created_at: '2026-12-28T10:00:00.000Z',
  updated_at: '2026-12-28T10:01:00.000Z',
  failure: null,
};

const PLATFORM_STEPS: Row[] = [
  { id: 'ps1', run_id: RUN_ID, ordinal: 0, name: 'Plan the job', specialist: null, tool_name: null, status: 'verified', required: true, output: {}, error: null, attempts: 1, max_attempts: 3, started_at: null, completed_at: null },
  { id: 'ps2', run_id: RUN_ID, ordinal: 1, name: 'Write the files to your Invicta workspace', specialist: null, tool_name: null, status: 'verified', required: true, output: {}, error: null, attempts: 1, max_attempts: 3, started_at: null, completed_at: null },
  { id: 'ps3', run_id: RUN_ID, ordinal: 2, name: 'Verify the files by readback', specialist: null, tool_name: null, status: 'verified', required: true, output: {}, error: null, attempts: 1, max_attempts: 3, started_at: null, completed_at: null },
];

const digest = (text: string) => createHash('sha256').update(text).digest('hex');

const PLATFORM_JOB_STAGED: Row = {
  run_id: RUN_ID,
  owner_id: OWNER,
  state: 'staged',
  checkpoint: {
    files: [
      { path: 'index.html', contentDigest: digest(INDEX_HTML), bytes: INDEX_HTML.length },
      { path: 'style.css', contentDigest: digest(STYLE_CSS), bytes: STYLE_CSS.length },
      { path: 'script.js', contentDigest: digest(SCRIPT_JS), bytes: SCRIPT_JS.length },
    ],
  },
  result: {
    files: [
      { path: 'index.html', contentDigest: digest(INDEX_HTML) },
      { path: 'style.css', contentDigest: digest(STYLE_CSS) },
      { path: 'script.js', contentDigest: digest(SCRIPT_JS) },
    ],
    previewFile: 'index.html',
    status: 'platform_staged',
  },
};

function platformTables(job: Row = PLATFORM_JOB_STAGED): Record<string, Row[]> {
  return {
    studio_runs: [PLATFORM_RUN],
    studio_run_steps: PLATFORM_STEPS,
    studio_run_events: [],
    studio_run_artifacts: [],
    ai_tasks: [],
    ai_task_logs: [],
    invicta_platform_jobs: [job],
  };
}

function platformBucket(): Record<string, string> {
  return {
    [`${OWNER}/${RUN_ID}/index.html`]: INDEX_HTML,
    [`${OWNER}/${RUN_ID}/style.css`]: STYLE_CSS,
    [`${OWNER}/${RUN_ID}/script.js`]: SCRIPT_JS,
  };
}

describe('1. the customer scope carries the platform lane', () => {
  it('platform_job is a customer execution kind and rides the shared filter', () => {
    expect(INVICTA_CUSTOMER_EXECUTION_KINDS).toContain('platform_job');
    expect(INVICTA_CUSTOMER_RUN_FILTER).toContain('platform_job');
  });

  it('a chat-directed platform job surfaces in run summaries (Jobs ledger + chat cards)', async () => {
    const internal: Row = { ...PLATFORM_RUN, id: 'run-internal', context: { plan_id: 'internal-paris' } };
    const summaries = await getRunSummaries(
      fakeDb({ studio_runs: [PLATFORM_RUN, internal], studio_run_steps: PLATFORM_STEPS, studio_run_events: [] }),
      OWNER,
      [RUN_ID, 'run-internal'],
    );
    expect([...summaries.keys()]).toEqual([RUN_ID]);
    expect(summaries.get(RUN_ID)).toMatchObject({ status: 'completed', preview_url: `/api/apps/invicta/jobs/${RUN_ID}/preview` });
    expect(summaries.get(RUN_ID)?.steps).toEqual({ total: 3, completed: 3 });
  });

  it("another customer's platform job stays invisible", async () => {
    const summaries = await getRunSummaries(fakeDb(platformTables()), 'customer-2', [RUN_ID]);
    expect(summaries.size).toBe(0);
    expect(await getInvictaReplayFeed(fakeDb(platformTables(), platformBucket()), 'customer-2', RUN_ID)).toBeNull();
  });
});

describe('2. the Library lands finished platform jobs as deliverables', () => {
  it('the preview item plus one item per built file, opening through the preview route', async () => {
    const items = await listInvictaLibrary(fakeDb(platformTables()), OWNER);
    const preview = items.find((i) => i.kind === 'preview');
    expect(preview?.uri).toBe(`/api/apps/invicta/jobs/${RUN_ID}/preview`);
    const files = items.filter((i) => i.artifactType === 'built_file');
    expect(files.map((f) => f.name)).toEqual(['index.html', 'style.css', 'script.js']);
    expect(files[0].uri).toBe(`/api/apps/invicta/jobs/${RUN_ID}/preview/index.html`);
    expect(files.every((f) => f.runId === RUN_ID)).toBe(true);
  });

  it('an unstaged platform job yields no file deliverables', async () => {
    const planned: Row = { ...PLATFORM_JOB_STAGED, state: 'planned', result: null };
    const items = await listInvictaLibrary(fakeDb(platformTables(planned)), OWNER);
    expect(items.filter((i) => i.artifactType === 'built_file')).toEqual([]);
  });
});

describe('3. the replay feed', () => {
  it('staged platform job: real file contents, verified states, preview file', async () => {
    const feed = await getInvictaReplayFeed(fakeDb(platformTables(), platformBucket()), OWNER, RUN_ID);
    expect(feed?.lane).toBe('platform');
    expect(feed?.staged).toBe(true);
    expect(feed?.previewFile).toBe('index.html');
    expect(feed?.files.map((f) => [f.path, f.state])).toEqual([
      ['index.html', 'verified'],
      ['style.css', 'verified'],
      ['script.js', 'verified'],
    ]);
    expect(feed?.files[0].content).toBe(INDEX_HTML);
    expect(feed?.files[0].label).toBe('The page itself — its words and layout');
  });

  it('mid-build: a written file reads written, an unwritten one reads planned', async () => {
    const planned: Row = { ...PLATFORM_JOB_STAGED, state: 'planned', result: null };
    const bucket = platformBucket();
    delete bucket[`${OWNER}/${RUN_ID}/style.css`];
    delete bucket[`${OWNER}/${RUN_ID}/script.js`];
    const feed = await getInvictaReplayFeed(fakeDb(platformTables(planned), bucket), OWNER, RUN_ID);
    expect(feed?.staged).toBe(false);
    expect(feed?.files.map((f) => f.state)).toEqual(['written', 'planned', 'planned']);
  });

  it('a candidate (connected-workspace) job derives its files from step work', async () => {
    const run: Row = {
      ...PLATFORM_RUN,
      id: 'run-g1',
      context: { invicta_execution_kind: 'candidate_patch' },
      preview_url: null,
    };
    const steps: Row[] = [
      {
        id: 'gs1', run_id: 'run-g1', ordinal: 0, name: 'Write the files', specialist: null, tool_name: null,
        status: 'verified', required: true, attempts: 1, max_attempts: 3, started_at: null, completed_at: null,
        error: null,
        output: {
          task_id: 't1', tool: 'studio.engineering.execute',
          result: { files: [{ path: 'src/page.ts', content: 'export const page = 1;' }], summary: 'Wrote it.' },
          evaluation: { status: 'PASS' },
        },
      },
    ];
    const feed = await getInvictaReplayFeed(
      fakeDb({ studio_runs: [run], studio_run_steps: steps, studio_run_events: [], studio_run_artifacts: [], ai_tasks: [], ai_task_logs: [], invicta_platform_jobs: [] }),
      OWNER,
      'run-g1',
    );
    expect(feed?.lane).toBe('workspace');
    expect(feed?.files).toEqual([
      { path: 'src/page.ts', label: 'The working code', content: 'export const page = 1;', contentTruncated: false, state: 'verified' },
    ]);
  });
});

describe('3b. the replay feed — the general lane', () => {
  const gitBlobShaOf = (text: string) => {
    const bytes = Buffer.from(text, 'utf8');
    return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  };
  const HTML_SHA = gitBlobShaOf(INDEX_HTML);
  const CSS_SHA = gitBlobShaOf(STYLE_CSS);

  const GENERAL_RUN: Row = {
    ...PLATFORM_RUN,
    id: 'run-g2',
    context: { invicta_execution_kind: 'general_job' },
    preview_url: `/api/apps/invicta/jobs/run-g2/preview`,
  };

  // The general lane's REAL step outputs (the transition function's
  // projections): the plan checkpoint and the result carry blob
  // identities and digests — never file content. Any content the
  // feed serves for this lane must come from the verified blob read.
  const GENERAL_STEPS: Row[] = [
    {
      id: 'gs-plan', run_id: 'run-g2', ordinal: 0, name: 'Plan the job', specialist: null, tool_name: null,
      status: 'verified', required: true, attempts: 1, max_attempts: 3, started_at: null, completed_at: null, error: null,
      output: {
        runId: 'run-g2', repo: 'customer/site',
        files: [
          { path: 'index.html', action: 'create', source: 'model', originalBlobSha: null, newBlobSha: HTML_SHA, contentDigest: digest(INDEX_HTML) },
          { path: 'style.css', action: 'create', source: 'model', originalBlobSha: null, newBlobSha: CSS_SHA, contentDigest: digest(STYLE_CSS) },
        ],
      },
    },
    {
      id: 'gs-build', run_id: 'run-g2', ordinal: 1, name: 'Write the files', specialist: null, tool_name: null,
      status: 'verified', required: true, attempts: 1, max_attempts: 3, started_at: null, completed_at: null, error: null,
      output: { branch: 'invicta/job-run-g2', commit: 'c'.repeat(40), baseSha: 'b'.repeat(40) },
    },
    {
      id: 'gs-verify', run_id: 'run-g2', ordinal: 2, name: 'Verify the files by readback', specialist: null, tool_name: null,
      status: 'verified', required: true, attempts: 1, max_attempts: 3, started_at: null, completed_at: null, error: null,
      output: {
        runId: 'run-g2', repo: 'customer/site', status: 'general_staged',
        files: [{ path: 'index.html', blobSha: HTML_SHA }, { path: 'style.css', blobSha: CSS_SHA }],
      },
    },
  ];

  const GENERAL_JOB_STAGED: Row = {
    run_id: 'run-g2',
    owner_id: OWNER,
    state: 'staged',
    scope: { repo: 'customer/site', project_ref: 'p'.repeat(20), workspace_id: 'ws-1', user_id: OWNER },
    result: {
      runId: 'run-g2', repo: 'customer/site', branch: 'invicta/job-run-g2',
      commit: 'c'.repeat(40), baseSha: 'b'.repeat(40),
      files: [{ path: 'index.html', blobSha: HTML_SHA }, { path: 'style.css', blobSha: CSS_SHA }],
      status: 'general_staged',
    },
  };

  const GENERAL_FILES: Row[] = [
    { run_id: 'run-g2', owner_id: OWNER, ordinal: 0, path: 'index.html', action: 'create', source: 'model', original_blob_sha: null, new_blob_sha: HTML_SHA, content_digest: digest(INDEX_HTML), state: 'staged' },
    { run_id: 'run-g2', owner_id: OWNER, ordinal: 1, path: 'style.css', action: 'create', source: 'model', original_blob_sha: null, new_blob_sha: CSS_SHA, content_digest: digest(STYLE_CSS), state: 'staged' },
  ];

  function generalTables(job: Row = GENERAL_JOB_STAGED, run: Row = GENERAL_RUN): Record<string, Row[]> {
    return {
      studio_runs: [run],
      studio_run_steps: GENERAL_STEPS,
      studio_run_events: [],
      studio_run_artifacts: [],
      ai_tasks: [],
      ai_task_logs: [],
      invicta_general_jobs: [job],
      invicta_general_job_files: GENERAL_FILES,
    };
  }

  function stubBlobFetch(blobs: Record<string, string>) {
    vi.stubGlobal('fetch', async (url: string) => {
      const sha = String(url).split('/').pop() ?? '';
      const text = blobs[sha];
      if (text === undefined) return { ok: false, status: 404, json: async () => ({}) };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          sha,
          encoding: 'base64',
          content: Buffer.from(text, 'utf8').toString('base64'),
        }),
      };
    });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('staged general job: files carry real content from the verified blob read — not from step work', async () => {
    stubBlobFetch({ [HTML_SHA]: INDEX_HTML, [CSS_SHA]: STYLE_CSS });
    const feed = await getInvictaReplayFeed(fakeDb(generalTables()), OWNER, 'run-g2');
    expect(feed?.lane).toBe('workspace');
    expect(feed?.staged).toBe(true);
    expect(feed?.previewFile).toBe('index.html');
    expect(feed?.files.map((f) => [f.path, f.state])).toEqual([
      ['index.html', 'verified'],
      ['style.css', 'verified'],
    ]);
    expect(feed?.files[0].content).toBe(INDEX_HTML);
    expect(feed?.files[1].content).toBe(STYLE_CSS);
    // The progressive assembly the customer watches: the page
    // alone first (its words and layout, styling not inlined yet),
    // styled once the styling part has landed.
    const pageOnly = assemblePreviewDocument(feed!.files, 'index.html', new Set(['index.html']));
    expect(pageOnly).toContain('Fresh Bread Daily');
    expect(pageOnly).not.toContain('#7c2d12');
    const styled = assemblePreviewDocument(feed!.files, 'index.html', new Set(['index.html', 'style.css']));
    expect(styled).toContain('#7c2d12');
    const stages = buildReplayStages(feed!);
    expect(stages.map((s) => s.kind)).toEqual(['goal', 'plan', 'file', 'file', 'verify', 'result']);
    expect(stages.every((s) => s.ready)).toBe(true);
  });

  it('mid-build general job: written parts read written and are ready; the finish is not claimed', async () => {
    stubBlobFetch({ [HTML_SHA]: INDEX_HTML, [CSS_SHA]: STYLE_CSS });
    const plannedJob: Row = { ...GENERAL_JOB_STAGED, state: 'planned', result: null };
    const runningRun: Row = { ...GENERAL_RUN, status: 'running', preview_url: null, completed_at: null };
    const feed = await getInvictaReplayFeed(fakeDb(generalTables(plannedJob, runningRun)), OWNER, 'run-g2');
    expect(feed?.staged).toBe(false);
    expect(feed?.files.map((f) => f.state)).toEqual(['written', 'written']);
    const stages = buildReplayStages(feed!);
    const furthest = replayFurthestReadyStageIndex(stages);
    expect(stages[furthest].filePath).toBe('style.css');
    expect(stages[stages.length - 1].kind).toBe('result');
    expect(stages[stages.length - 1].ready).toBe(false);
  });

  it('a blob that cannot be read back degrades that one file — never invented content, never a failed feed', async () => {
    stubBlobFetch({ [HTML_SHA]: INDEX_HTML });
    const plannedJob: Row = { ...GENERAL_JOB_STAGED, state: 'planned', result: null };
    const feed = await getInvictaReplayFeed(fakeDb(generalTables(plannedJob)), OWNER, 'run-g2');
    expect(feed?.files.map((f) => [f.path, f.content, f.state])).toEqual([
      ['index.html', INDEX_HTML, 'written'],
      ['style.css', null, 'planned'],
    ]);
  });

  it("another customer's general job stays invisible", async () => {
    stubBlobFetch({ [HTML_SHA]: INDEX_HTML, [CSS_SHA]: STYLE_CSS });
    expect(await getInvictaReplayFeed(fakeDb(generalTables()), 'customer-2', 'run-g2')).toBeNull();
  });
});

describe('4. the demonstration stages and pacing', () => {
  const feed: ReplayFeedData = {
    run: { id: RUN_ID, goal: 'Build a one-page site for my bakery', status: 'completed', previewUrl: `/api/apps/invicta/jobs/${RUN_ID}/preview`, createdAt: PLATFORM_RUN.created_at, completedAt: PLATFORM_RUN.completed_at },
    kind: 'studio',
    lane: 'platform',
    staged: true,
    previewFile: 'index.html',
    failure: null,
    terminal: true,
    steps: [],
    files: [
      { path: 'index.html', label: friendlyFileLabel('index.html'), content: INDEX_HTML, contentTruncated: false, state: 'verified' },
      { path: 'style.css', label: friendlyFileLabel('style.css'), content: STYLE_CSS, contentTruncated: false, state: 'verified' },
    ],
  };

  it('stages land in order, in plain words: ask → plan → each part → check → finished page', () => {
    const stages = buildReplayStages(feed);
    expect(stages.map((s) => s.kind)).toEqual(['goal', 'plan', 'file', 'file', 'verify', 'result']);
    expect(stages.map((s) => s.title)).toEqual([
      'What you asked for',
      'The plan',
      'The page itself — its words and layout',
      'The colors and styling',
      'Checking the work',
      'Your finished page',
    ]);
    expect(stages.every((s) => s.ready)).toBe(true);
  });

  it('each stage lands before the next begins: the reveal is paced, never a wall', () => {
    const fileStage = buildReplayStages(feed).find((s) => s.filePath === 'index.html')!;
    const total = replayStageUnits(fileStage);
    expect(total).toBeGreaterThan(1);
    // Half a second in, only part of the file is showing.
    expect(replayRevealedUnits(fileStage, 500)).toBeLessThan(total);
    expect(replayStageComplete(fileStage, 500)).toBe(false);
    // After the dwell and the full reveal, the stage has landed.
    expect(replayRevealedUnits(fileStage, 60_000)).toBe(total);
    expect(replayStageComplete(fileStage, 60_000)).toBe(true);
    expect(replayRevealedText(fileStage, 60_000)).toBe(INDEX_HTML);
  });

  it('a failed job ends on the failure stage — with the blank-delivery reason in plain words', () => {
    const failed = buildReplayStages({ ...feed, run: { ...feed.run, status: 'failed' }, failure: 'INVICTA_PLATFORM_BLANK_DELIVERY', staged: false });
    const last = failed[failed.length - 1];
    expect(last.kind).toBe('failed');
    expect(last.caption).toContain('came out blank');
    expect(last.caption).toContain('refunded');
    expect(failed.some((s) => s.kind === 'result')).toBe(false);
  });
});

describe('5. the right-pane assembly and the hands-on try-it layer', () => {
  const files = [
    { path: 'index.html', label: friendlyFileLabel('index.html'), content: INDEX_HTML, contentTruncated: false, state: 'verified' as const },
    { path: 'style.css', label: friendlyFileLabel('style.css'), content: STYLE_CSS, contentTruncated: false, state: 'verified' as const },
    { path: 'script.js', label: friendlyFileLabel('script.js'), content: SCRIPT_JS, contentTruncated: false, state: 'verified' as const },
  ];

  it('assembles the real page with its own styling and actions inlined', () => {
    const doc = assemblePreviewDocument(files, 'index.html');
    expect(doc).toContain('Fresh Bread Daily');
    expect(doc).toContain(STYLE_CSS);
    expect(doc).toContain(SCRIPT_JS);
    expect(doc).not.toContain('href="style.css"');
  });

  it('assembles only the parts that have landed so far', () => {
    const doc = assemblePreviewDocument(files, 'index.html', new Set(['index.html']));
    expect(doc).toContain('Fresh Bread Daily');
    expect(doc).toContain('href="style.css"');
  });

  it('hands-on: the person types a headline and picks a color — the page responds', () => {
    expect(extractHeadline(INDEX_HTML)).toBe('Fresh Bread Daily');
    const doc = assemblePreviewDocument(files, 'index.html', undefined, {
      headline: "Maria's Fresh Bakery",
      accent: '#1d4ed8',
    });
    expect(doc).toContain("Maria's Fresh Bakery");
    expect(doc).not.toContain('>Fresh Bread Daily<');
    expect(doc).toContain('#1d4ed8');
    // The try-it layer never touches the stored file.
    expect(files[0].content).toBe(INDEX_HTML);
  });
});

describe('6. the blank-page gate', () => {
  it('visible text: titles do not rescue a blank body; real body text and alt text count', () => {
    expect(visibleBodyText('<html><head><title>A Very Long Bakery Title Here</title></head><body></body></html>')).toBe('');
    expect(visibleBodyText(INDEX_HTML)).toContain('Fresh Bread Daily');
    expect(visibleBodyText('<body><img src="x.png" alt="Fresh bread and cakes"></body>')).toContain('Fresh bread and cakes');
    expect(visibleBodyText('<body><script>document.write("hello world")</script></body>')).toBe('');
  });

  it('the assessor: blank fails, hidden fails, real content passes', () => {
    expect(assessStagedPage('<html><body>   </body></html>', []).ok).toBe(false);
    expect(assessStagedPage(INDEX_HTML, ['body { display: none; }']).ok).toBe(false);
    expect(assessStagedPage(INDEX_HTML, [STYLE_CSS]).ok).toBe(true);
    expect(assessStagedPage(INDEX_HTML, [STYLE_CSS]).visibleTextLength).toBeGreaterThan(10);
  });

  it('the fault class: a blank delivery is Invicta-fault (refunded by the settle)', () => {
    expect(invictaFailureFault('INVICTA_PLATFORM_BLANK_DELIVERY')).toBe('invicta');
  });

  function publishDeps(contents: Record<string, string>) {
    const job: PlatformJob = {
      runId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      ownerId: 'ffffffff-1111-2222-3333-444444444444',
      scope: { workspace: 'invicta_platform', user_id: 'ffffffff-1111-2222-3333-444444444444' },
      goal: 'Build a one-page site for my bakery',
      modelId: 'elevate',
      intensity: 'standard',
      creditReceiptId: '99999999-8888-7777-6666-555555555555',
      creditCost: 2,
      state: 'planned',
      result: null,
    };
    const checkpoint: PlatformCheckpoint = {
      runId: job.runId,
      ownerId: job.ownerId,
      workspace: 'invicta_platform',
      files: Object.entries(contents).map(([path, content]) => ({
        path,
        action: 'create' as const,
        contentDigest: digest(content),
        bytes: Buffer.byteLength(content),
      })),
      inference: {
        dispatchId: '12345678-1234-1234-1234-123456789012',
        provider: 'elevate',
        model: 'elevate-admin-runtime',
        promptTokens: 100,
        completionTokens: 200,
        totalTokens: 300,
      },
      creditReceiptId: job.creditReceiptId,
    };
    const staged: unknown[] = [];
    const deps = {
      store: {
        load: async () => job,
        verifyCredit: async () => true,
        beginInference: async () => null,
        savePlan: async () => true,
        loadCheckpoint: async () => checkpoint,
        recordStaged: async (_job: PlatformJob, result: unknown) => {
          staged.push(result);
          return true;
        },
        refund: async () => false,
        fail: async () => true,
      },
      files: {
        put: async () => {},
        get: async (_o: string, _r: string, path: string) =>
          path in contents ? Buffer.from(contents[path], 'utf8') : null,
      },
      adapter: async () => null,
    };
    return { deps: deps as never, staged };
  }

  it('publish stages a page with real content', async () => {
    // The fixture page references script.js, so the delivery must
    // contain it — a delivery missing a file its own page references
    // is the phantom-asset defect (describe 7) and no longer stages.
    const { deps, staged } = publishDeps({ 'index.html': INDEX_HTML, 'style.css': STYLE_CSS, 'script.js': SCRIPT_JS });
    const result = await publishCustomerPlatformJob(deps, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'ffffffff-1111-2222-3333-444444444444');
    expect(result.status).toBe('platform_staged');
    expect(staged).toHaveLength(1);
  });

  it('publish refuses a blank page: INVICTA_PLATFORM_BLANK_DELIVERY, nothing staged', async () => {
    const blank = '<!doctype html><html><head><title>Maria\'s Bakery — Fresh Bread Daily</title></head><body></body></html>';
    const { deps, staged } = publishDeps({ 'index.html': blank });
    await expect(
      publishCustomerPlatformJob(deps, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'ffffffff-1111-2222-3333-444444444444'),
    ).rejects.toThrow('INVICTA_PLATFORM_BLANK_DELIVERY');
    expect(staged).toEqual([]);
  });
});

describe('7. the design-output fix — design contract, phantom assets, planning liveness', () => {
  const RUN = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const OWNER = 'ffffffff-1111-2222-3333-444444444444';
  const RECEIPT = '99999999-8888-7777-6666-555555555555';
  const DISPATCH = '12345678-1234-1234-1234-123456789012';

  it('unresolvedLocalReferences: a referenced-but-undelivered image is a phantom', () => {
    const files = [
      { path: 'index.html', content: '<html><body><img src="hero.jpg" alt="Fresh bread"><link rel="stylesheet" href="style.css"></body></html>' },
      { path: 'style.css', content: 'body { color: #333; }' },
    ];
    expect(unresolvedLocalReferences(files)).toEqual(['index.html -> hero.jpg']);
  });

  it('unresolvedLocalReferences: delivered files, anchors, schemes and goal-given URLs resolve', () => {
    const files = [
      {
        path: 'index.html',
        content:
          '<html><head><link rel="stylesheet" href="./style.css"></head><body>' +
          '<a href="#menu">Menu</a><a href="tel:(317)314-3757">Call</a>' +
          '<a href="https://example.com/book">Book</a>' +
          '<img src="data:image/svg+xml;base64,AAAA" alt="dot">' +
          '<svg><rect width="10" height="10"/></svg></body></html>',
      },
      { path: 'style.css', content: 'body { background: #fff8ec; }' },
    ];
    expect(unresolvedLocalReferences(files)).toEqual([]);
  });

  it('unresolvedLocalReferences: CSS url() and subdirectory resolution are checked', () => {
    const files = [
      { path: 'index.html', content: '<html><body><link rel="stylesheet" href="css/main.css"></body></html>' },
      { path: 'css/main.css', content: '.hero { background-image: url("../images/hero.jpg"); } .ok { background: url("paper.png"); }' },
      { path: 'css/paper.png', content: 'not really a png — a delivered path is a delivered path' },
    ];
    expect(unresolvedLocalReferences(files)).toEqual(['css/main.css -> ../images/hero.jpg']);
  });

  function prepareDeps(
    modelFiles: Array<{ path: string; content: string }> | Array<Array<{ path: string; content: string }>>,
    jobOverrides: Partial<PlatformJob> = {},
    extras: Record<string, unknown> = {},
  ) {
    const answers: Array<Array<{ path: string; content: string }>> =
      modelFiles.length > 0 && Array.isArray(modelFiles[0])
        ? (modelFiles as Array<Array<{ path: string; content: string }>>)
        : [modelFiles as Array<{ path: string; content: string }>];
    const job: PlatformJob = {
      runId: RUN,
      ownerId: OWNER,
      scope: { workspace: 'invicta_platform', user_id: OWNER },
      goal: 'Build a one-page website for my bakery. Use warm cream and deep burgundy with gold accents.',
      modelId: 'elevate',
      intensity: 'standard',
      creditReceiptId: RECEIPT,
      creditCost: 2,
      state: 'reserved',
      result: null,
      ...jobOverrides,
    };
    let saved: PlatformCheckpoint | null = null;
    const promptsSeen: string[] = [];
    let manifestCount = 0;
    const puts: string[] = [];
    const deps = {
      store: {
        load: async () => job,
        verifyCredit: async () => true,
        beginInference: async () => DISPATCH,
        savePlan: async (_job: PlatformJob, checkpoint: PlatformCheckpoint) => {
          saved = JSON.parse(JSON.stringify(checkpoint)) as PlatformCheckpoint;
          return true;
        },
        loadCheckpoint: async () => saved,
        recordStaged: async () => true,
        refund: async () => false,
        fail: async () => true,
      },
      files: {
        put: async (_o: string, _r: string, path: string) => { puts.push(path); },
        get: async () => null,
      },
      adapter: async () => ({
        provider: 'elevate' as const,
        model: 'elevate-admin-runtime',
        available: async () => true,
        invoke: async (input: { prompt: string }) => {
          promptsSeen.push(input.prompt);
          // The split protocol (Dec 28, 2026): a turn is ONE manifest
          // invoke (its prompt carries no "write" field; it answers
          // with the turn's file paths and briefs) followed by one
          // invoke per file (the prompt's "write" names the file; it
          // answers with that file's scripted content). The script
          // advances per manifest invoke, so `answers` stays a list
          // of per-turn file sets exactly as the tests script them.
          const parsed = JSON.parse(input.prompt) as { write?: { path: string } };
          if (!parsed.write) manifestCount += 1;
          const files = answers[Math.min(manifestCount - 1, answers.length - 1)];
          if (parsed.write) {
            const file = files.find((f) => f.path === parsed.write.path);
            if (!file) throw new Error('fake adapter was asked for an unscripted file');
            return {
              provider: 'elevate' as const,
              model: 'elevate-admin-runtime',
              content: JSON.stringify({ path: file.path, content: file.content }),
              usage: { promptTokens: 100, completionTokens: 200, totalTokens: 300 },
            };
          }
          return {
            provider: 'elevate' as const,
            model: 'elevate-admin-runtime',
            content: JSON.stringify({ files: files.map((f) => ({ path: f.path, brief: 'Scripted test file ' + f.path })) }),
            usage: { promptTokens: 100, completionTokens: 200, totalTokens: 300 },
          };
        },
      }),
    };
    Object.assign(deps, extras);
    // turnPrompts: the manifest prompt of each turn — the split
    // protocol's per-turn unit (one manifest + one invoke per
    // file), which is what the prompt-count assertions measure.
    const turnPrompts = () => promptsSeen.filter((p) => {
      try { return !('write' in (JSON.parse(p) as Record<string, unknown>)); } catch { return false; }
    });
    return { deps: deps as never, puts, prompt: () => promptsSeen[promptsSeen.length - 1] ?? '', prompts: () => promptsSeen, turnPrompts, job };
  }

  const DESIGNED_FILES = [
    {
      path: 'index.html',
      content:
        '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">' +
        '<title>Mabel\u2019s Hearth Bakery</title><link rel="stylesheet" href="style.css"></head><body>' +
        '<header><h1>Mabel\u2019s Hearth Bakery</h1><p>Baked at dawn, gone by noon</p>' +
        '<svg viewBox="0 0 100 40"><rect width="100" height="40" fill="#800020"/></svg></header>' +
        '<section><h2>Our Menu</h2><p>Sourdough Loaf $9 — fresh every morning from our ovens.</p></section>' +
        '<a href="tel:(317)314-3757">Call to Order</a></body></html>',
    },
    {
      path: 'style.css',
      content: ':root { --cream: #fff8ec; --burgundy: #800020; --gold: #c9a227; } body { background: var(--cream); color: var(--burgundy); }',
    },
  ];

  it('prepare carries the design contract in the plan prompt', async () => {
    const { deps, prompt } = prepareDeps(DESIGNED_FILES);
    await prepareCustomerPlatformJob(deps, RUN, OWNER);
    expect(prompt()).toContain('DESIGN CONTRACT');
    expect(prompt()).toContain('never a bare bulleted list');
    expect(prompt()).toContain('deep burgundy');
  });

  it('prepare accepts a designed page whose references all resolve', async () => {
    const { deps, puts } = prepareDeps(DESIGNED_FILES);
    const checkpoint = await prepareCustomerPlatformJob(deps, RUN, OWNER);
    expect(checkpoint.files.map((f) => f.path)).toEqual(['index.html', 'style.css']);
    expect(puts).toEqual(['index.html', 'style.css']);
  });

  it('prepare rejects a page that references an image it does not deliver', async () => {
    const phantom = [
      { path: 'index.html', content: '<html><body><h1>Bakery</h1><img src="hero.jpg" alt="Fresh bread and pastries on a wooden counter"></body></html>' },
    ];
    const { deps, puts } = prepareDeps(phantom);
    await expect(prepareCustomerPlatformJob(deps, RUN, OWNER)).rejects.toThrow('INVICTA_PLATFORM_INVALID_MODEL_OUTPUT');
    expect(puts).toEqual([]);
  });

  it('prepare re-asks once with the phantom named, and accepts the corrected page', async () => {
    const phantom = [
      { path: 'index.html', content: '<html><body><h1>Bakery</h1><img src="hero.jpg" alt="Fresh bread and pastries on a wooden counter"></body></html>' },
    ];
    const { deps, puts, turnPrompts } = prepareDeps([phantom, DESIGNED_FILES]);
    const checkpoint = await prepareCustomerPlatformJob(deps, RUN, OWNER);
    expect(checkpoint.files.map((f) => f.path)).toEqual(['index.html', 'style.css']);
    expect(puts).toEqual(['index.html', 'style.css']);
    expect(turnPrompts()).toHaveLength(2);
    expect(turnPrompts()[1]).toContain('CORRECTION');
    expect(turnPrompts()[1]).toContain('hero.jpg');
    expect(turnPrompts()[1]).toContain('inline SVG');
  });

  it('prepare re-asks on unparseable output to the turn bound, then fails truthfully if it stays invalid', async () => {
    const phantom = [
      { path: 'index.html', content: '<html><body><h1>Bakery</h1><img src="hero.jpg" alt="Fresh bread"></body></html>' },
    ];
    const { deps, puts, turnPrompts } = prepareDeps([phantom, phantom]);
    await expect(prepareCustomerPlatformJob(deps, RUN, OWNER)).rejects.toThrow('INVICTA_PLATFORM_INVALID_MODEL_OUTPUT');
    expect(turnPrompts()).toHaveLength(4);
    expect(puts).toEqual([]);
  });

  it('prepare CREATES a referenced picture and delivers it in the package', async () => {
    const phantom = [
      { path: 'index.html', content: '<html><head><title>Bakery</title></head><body><h1>Mabel\u2019s Hearth Bakery</h1><img src="hero.jpg" alt="Fresh bread and pastries on a wooden counter"><p>Baked at dawn, gone by noon — sourdough, croissants and pies every morning.</p></body></html>' },
    ];
    const turns: Array<{ turn: number; defects: string[]; imagesCreated: Array<{ path: string; creditsCharged: number; standIn: boolean }> }> = [];
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const { deps, puts, turnPrompts } = prepareDeps(phantom, {}, {
      createImage: async () => ({ bytes: png, contentType: 'image/png', creditsCharged: 0 }),
      recordTurn: async (record: never) => { turns.push(record); },
    });
    const checkpoint = await prepareCustomerPlatformJob(deps, RUN, OWNER);
    expect(checkpoint.files.map((f) => f.path)).toEqual(['index.html', 'hero.jpg']);
    expect(puts).toEqual(['index.html', 'hero.jpg']);
    expect(turnPrompts()).toHaveLength(1);
    expect(turns).toHaveLength(1);
    expect(turns[0].defects).toEqual([]);
    expect(turns[0].imagesCreated).toEqual([{ path: 'hero.jpg', creditsCharged: 0, standIn: false }]);
  });

  it('the in-job loop corrects a defect on a later turn and records every turn', async () => {
    const blank = [
      { path: 'index.html', content: '<html><head><title>x</title></head><body></body></html>' },
    ];
    const turns: Array<{ turn: number; defects: string[] }> = [];
    const { deps, turnPrompts } = prepareDeps([blank, DESIGNED_FILES], {}, {
      recordTurn: async (record: never) => { turns.push(record); },
    });
    const checkpoint = await prepareCustomerPlatformJob(deps, RUN, OWNER);
    expect(checkpoint.files.map((f) => f.path)).toEqual(['index.html', 'style.css']);
    expect(turnPrompts()).toHaveLength(2);
    expect(turns.map((r) => r.turn)).toEqual([1, 2]);
    expect(turns[0].defects.join(' ')).toContain('blank');
    expect(turns[1].defects).toEqual([]);
  });

  it('a declared customer-own asset is provisioned as a labeled stand-in', async () => {
    const withLogo = [
      { path: 'index.html', content: '<html><head><title>Bakery</title></head><body><h1>Mabel\u2019s Hearth Bakery</h1><img src="logo.png" alt="Bakery logo"><p>Baked at dawn, gone by noon — sourdough, croissants and pies every morning.</p></body></html>' },
    ];
    const turns: Array<{ standInNotes: string[] }> = [];
    const { deps } = prepareDeps(withLogo, {}, {
      createImage: async () => ({ bytes: Buffer.from([1, 2, 3]), contentType: 'image/png', creditsCharged: 1 }),
      recordTurn: async (record: never) => { turns.push(record); },
    });
    const checkpoint = await prepareCustomerPlatformJob(deps, RUN, OWNER);
    expect(checkpoint.files.map((f) => f.path)).toContain('logo.png');
    expect(turns[0].standInNotes.join(' ')).toContain('stand-in');
  });

  it('a planning job inside its liveness window is in flight, not wedged', async () => {
    const { deps } = prepareDeps(DESIGNED_FILES, {
      state: 'planning',
      dispatchId: DISPATCH,
      stateChangedAt: new Date().toISOString(),
    });
    await expect(prepareCustomerPlatformJob(deps, RUN, OWNER)).rejects.toThrow('INVICTA_PLATFORM_INFERENCE_IN_FLIGHT');
  });

  it('a planning job past its liveness window reconciles', async () => {
    const { deps } = prepareDeps(DESIGNED_FILES, {
      state: 'planning',
      dispatchId: DISPATCH,
      stateChangedAt: new Date(Date.now() - 3_600_000).toISOString(),
    });
    await expect(prepareCustomerPlatformJob(deps, RUN, OWNER)).rejects.toThrow('INVICTA_PLATFORM_INFERENCE_RECONCILIATION_REQUIRED');
  });

  it('publish refuses a page whose hero image was never built', async () => {
    const contents: Record<string, string> = {
      'index.html':
        '<!doctype html><html><head><title>Mabel\u2019s Hearth Bakery</title><link rel="stylesheet" href="style.css"></head>' +
        '<body><h1>Mabel\u2019s Hearth Bakery</h1><img src="hero.jpg" alt="Fresh bread and pastries">' +
        '<p>Baked at dawn, gone by noon — sourdough, croissants and pies every morning.</p></body></html>',
      'style.css': 'body { background: #f0e68c; color: #d2691e; }',
    };
    const job: PlatformJob = {
      runId: RUN, ownerId: OWNER,
      scope: { workspace: 'invicta_platform', user_id: OWNER },
      goal: 'Build a one-page site for my bakery',
      modelId: 'elevate', intensity: 'standard',
      creditReceiptId: RECEIPT, creditCost: 2, state: 'planned', result: null,
    };
    const checkpoint: PlatformCheckpoint = {
      runId: RUN, ownerId: OWNER, workspace: 'invicta_platform',
      files: Object.entries(contents).map(([path, content]) => ({
        path, action: 'create' as const,
        contentDigest: digest(content), bytes: Buffer.byteLength(content),
      })),
      inference: {
        dispatchId: DISPATCH, provider: 'elevate', model: 'elevate-admin-runtime',
        promptTokens: 100, completionTokens: 200, totalTokens: 300,
      },
      creditReceiptId: RECEIPT,
    };
    const staged: unknown[] = [];
    const deps = {
      store: {
        load: async () => job,
        verifyCredit: async () => true,
        beginInference: async () => null,
        savePlan: async () => true,
        loadCheckpoint: async () => checkpoint,
        recordStaged: async (_job: PlatformJob, result: unknown) => { staged.push(result); return true; },
        refund: async () => false,
        fail: async () => true,
      },
      files: {
        put: async () => {},
        get: async (_o: string, _r: string, path: string) =>
          path in contents ? Buffer.from(contents[path], 'utf8') : null,
      },
      adapter: async () => null,
    };
    await expect(
      publishCustomerPlatformJob(deps as never, RUN, OWNER),
    ).rejects.toThrow('INVICTA_PLATFORM_PHANTOM_ASSET_DELIVERY');
    expect(staged).toEqual([]);
    expect(invictaFailureFault('INVICTA_PLATFORM_PHANTOM_ASSET_DELIVERY')).toBe('invicta');
  });
});

describe('8. the skip bound — a fast-forward through what exists, never a claim about what does not', () => {
  // The Dec 28, 2026 customer-path walk: with the job still at
  // planning 0/3, "Skip to the finished page" presented the
  // finished-page stage with every step marked complete. The bound
  // below is what the presenter may jump to — and no further.
  const baseFeed: ReplayFeedData = {
    run: { id: RUN_ID, goal: 'Build a one-page site for my bakery', status: 'running', previewUrl: null, createdAt: PLATFORM_RUN.created_at, completedAt: null },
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

  it('a job still planning: the furthest ready stage is the plan — never the finished page', () => {
    const stages = buildReplayStages(baseFeed);
    expect(stages.map((s) => [s.kind, s.ready])).toEqual([
      ['goal', true],
      ['plan', true],
      ['verify', false],
      ['result', false],
    ]);
    const furthest = replayFurthestReadyStageIndex(stages);
    expect(stages[furthest].kind).toBe('plan');
    expect(stages[furthest].kind).not.toBe('result');
  });

  it('mid-build: written parts are skippable, unwritten parts and the finish are not', () => {
    const feed: ReplayFeedData = {
      ...baseFeed,
      previewFile: 'index.html',
      files: [
        { path: 'index.html', label: friendlyFileLabel('index.html'), content: INDEX_HTML, contentTruncated: false, state: 'written' },
        { path: 'style.css', label: friendlyFileLabel('style.css'), content: null, contentTruncated: false, state: 'planned' },
      ],
    };
    const stages = buildReplayStages(feed);
    const furthest = replayFurthestReadyStageIndex(stages);
    expect(stages[furthest].filePath).toBe('index.html');
    expect(stages[furthest + 1].filePath).toBe('style.css');
    expect(stages[stages.length - 1].kind).toBe('result');
    expect(stages[stages.length - 1].ready).toBe(false);
  });

  it('a staged job: every stage is ready and the bound is the finished page itself', () => {
    const feed: ReplayFeedData = {
      ...baseFeed,
      run: { ...baseFeed.run, status: 'completed', previewUrl: `/api/apps/invicta/jobs/${RUN_ID}/preview`, completedAt: PLATFORM_RUN.completed_at },
      staged: true,
      terminal: true,
      previewFile: 'index.html',
      files: [
        { path: 'index.html', label: friendlyFileLabel('index.html'), content: INDEX_HTML, contentTruncated: false, state: 'verified' },
      ],
    };
    const stages = buildReplayStages(feed);
    expect(stages.every((s) => s.ready)).toBe(true);
    expect(replayFurthestReadyStageIndex(stages)).toBe(stages.length - 1);
    expect(stages[replayFurthestReadyStageIndex(stages)].kind).toBe('result');
  });
});

describe('9. the preview entry redirect — relative, so no internal origin can reach the browser', () => {
  // Defect B of the Dec 28, 2026 walk: "Open your page" opened
  // https://0.0.0.0:3000/api/apps/invicta/jobs/<id>/preview/index.html
  // — the preview route built its entry-file redirect from the
  // request URL, which behind the proxy hop carries the internal
  // bind origin. The serving core now answers with a relative
  // Location the browser resolves against the public origin it
  // actually used (the same host — primary stays primary, the LMS
  // backup stays the backup).
  it('the no-path preview request redirects to the entry file at a relative Location', async () => {
    const { serveInvictaPreviewFile } = await import('@/lib/invicta/preview-serving');
    const db = fakeDb(platformTables(), platformBucket());
    const response = await serveInvictaPreviewFile({
      db: db as never,
      userId: OWNER,
      runId: RUN_ID,
      viaBackup: false,
    });
    expect(response.status).toBe(307);
    const location = response.headers.get('location') ?? '';
    expect(location).toBe(`/api/apps/invicta/jobs/${RUN_ID}/preview/index.html`);
    expect(location).not.toMatch(/^https?:\/\//);
    expect(location).not.toContain('0.0.0.0');
  });
});

describe('10. the preview route serves the planned checkpoint — the live build view (Jan 1, 2027)', () => {
  // The Studio's live dual-pane view stands or falls on this: from
  // 'planned' onward the job's exact final bytes already exist
  // (platform: in the bucket, under the durable checkpoint; general:
  // as verified git blobs named by the checkpoint file rows), and
  // publish only verifies them. The preview route now serves those
  // bytes with X-Invicta-Preview-State: building, so the customer
  // watches the real page while it is still being checked — and
  // returns to its 404 in every state before the files exist.
  const gitBlobSha = (text: string) =>
    createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest('hex');
  const HTML_SHA_10 = gitBlobSha(INDEX_HTML);
  const CSS_SHA_10 = gitBlobSha(STYLE_CSS);

  function servingDb(tables: Record<string, Row[]>, bucket: Record<string, string> = {}) {
    return {
      from: (table: string) => new FakeQuery(tables[table] ?? []),
      storage: {
        from: () => ({
          download: async (path: string) =>
            path in bucket
              ? {
                  data: {
                    arrayBuffer: async () =>
                      new TextEncoder().encode(bucket[path]).buffer as ArrayBuffer,
                  },
                  error: null,
                }
              : { data: null, error: { message: 'not found' } },
        }),
      },
    } as never;
  }

  function stubBlobFetch10(blobs: Record<string, string>) {
    vi.stubGlobal('fetch', async (url: string) => {
      const sha = String(url).split('/').pop() ?? '';
      const text = blobs[sha];
      if (text === undefined) return { ok: false, status: 404, json: async () => ({}) };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          sha,
          encoding: 'base64',
          content: Buffer.from(text, 'utf8').toString('base64'),
        }),
      };
    });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const PLATFORM_JOB_PLANNED: Row = {
    ...PLATFORM_JOB_STAGED,
    state: 'planned',
    result: null,
  };

  it('platform planned: the entry redirect carries the building state', async () => {
    const { serveInvictaPreviewFile } = await import('@/lib/invicta/preview-serving');
    const db = servingDb(platformTables(PLATFORM_JOB_PLANNED), platformBucket());
    const response = await serveInvictaPreviewFile({ db, userId: OWNER, runId: RUN_ID, viaBackup: false });
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(`/api/apps/invicta/jobs/${RUN_ID}/preview/index.html`);
    expect(response.headers.get('x-invicta-preview-state')).toBe('building');
  });

  it('platform planned: the written files serve from the bucket, labeled building', async () => {
    const { serveInvictaPreviewFile } = await import('@/lib/invicta/preview-serving');
    const db = servingDb(platformTables(PLATFORM_JOB_PLANNED), platformBucket());
    const page = await serveInvictaPreviewFile({
      db, userId: OWNER, runId: RUN_ID, path: ['index.html'], viaBackup: false,
    });
    expect(page.status).toBe(200);
    expect(page.headers.get('x-invicta-preview-state')).toBe('building');
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(await page.text()).toBe(INDEX_HTML);
    const css = await serveInvictaPreviewFile({
      db, userId: OWNER, runId: RUN_ID, path: ['style.css'], viaBackup: false,
    });
    expect(css.status).toBe(200);
    expect(await css.text()).toBe(STYLE_CSS);
    const stranger = await serveInvictaPreviewFile({
      db, userId: OWNER, runId: RUN_ID, path: ['secret.txt'], viaBackup: false,
    });
    expect(stranger.status).toBe(404);
  });

  it('platform planned: the entry derivation matches publish (src/index.html before a loose .html)', async () => {
    const { serveInvictaPreviewFile } = await import('@/lib/invicta/preview-serving');
    const job: Row = {
      ...PLATFORM_JOB_PLANNED,
      checkpoint: {
        files: [
          { path: 'notes.html', contentDigest: digest(INDEX_HTML), bytes: INDEX_HTML.length },
          { path: 'src/index.html', contentDigest: digest(INDEX_HTML), bytes: INDEX_HTML.length },
        ],
      },
    };
    const db = servingDb(platformTables(job), platformBucket());
    const response = await serveInvictaPreviewFile({ db, userId: OWNER, runId: RUN_ID, viaBackup: false });
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(`/api/apps/invicta/jobs/${RUN_ID}/preview/src/index.html`);
  });

  it('platform planning (no files written yet): still a 404 — nothing is shown before it exists', async () => {
    const { serveInvictaPreviewFile } = await import('@/lib/invicta/preview-serving');
    const job: Row = { ...PLATFORM_JOB_PLANNED, state: 'planning', checkpoint: null };
    const db = servingDb(platformTables(job), platformBucket());
    const response = await serveInvictaPreviewFile({
      db, userId: OWNER, runId: RUN_ID, path: ['index.html'], viaBackup: false,
    });
    expect(response.status).toBe(404);
    expect(response.headers.get('x-invicta-preview-state')).toBeNull();
  });

  it('platform staged: the same files now serve labeled staged', async () => {
    const { serveInvictaPreviewFile } = await import('@/lib/invicta/preview-serving');
    const db = servingDb(platformTables(), platformBucket());
    const page = await serveInvictaPreviewFile({
      db, userId: OWNER, runId: RUN_ID, path: ['index.html'], viaBackup: false,
    });
    expect(page.status).toBe(200);
    expect(page.headers.get('x-invicta-preview-state')).toBe('staged');
    expect(await page.text()).toBe(INDEX_HTML);
  });

  const GENERAL_RUN_10: Row = {
    ...PLATFORM_RUN,
    id: 'run-g10',
    context: { invicta_execution_kind: 'general_job' },
    status: 'running',
    preview_url: null,
    completed_at: null,
  };
  const GENERAL_JOB_PLANNED_10: Row = {
    run_id: 'run-g10',
    owner_id: OWNER,
    state: 'planned',
    scope: { repo: 'customer/site', project_ref: 'p'.repeat(20), workspace_id: 'ws-1', user_id: OWNER },
    result: null,
  };
  const GENERAL_FILES_PLANNED_10: Row[] = [
    { run_id: 'run-g10', owner_id: OWNER, ordinal: 0, path: 'index.html', action: 'create', source: 'model', original_blob_sha: null, new_blob_sha: HTML_SHA_10, content_digest: digest(INDEX_HTML), state: 'planned' },
    { run_id: 'run-g10', owner_id: OWNER, ordinal: 1, path: 'style.css', action: 'create', source: 'model', original_blob_sha: null, new_blob_sha: CSS_SHA_10, content_digest: digest(STYLE_CSS), state: 'planned' },
  ];

  function generalTables10(job: Row = GENERAL_JOB_PLANNED_10, files: Row[] = GENERAL_FILES_PLANNED_10) {
    return {
      studio_runs: [GENERAL_RUN_10],
      invicta_general_jobs: [job],
      invicta_general_job_files: files,
    };
  }

  it('general planned: the entry redirect and the verified blob serve, labeled building', async () => {
    const { serveInvictaPreviewFile } = await import('@/lib/invicta/preview-serving');
    stubBlobFetch10({ [HTML_SHA_10]: INDEX_HTML, [CSS_SHA_10]: STYLE_CSS });
    const db = servingDb(generalTables10());
    const landing = await serveInvictaPreviewFile({ db, userId: OWNER, runId: 'run-g10', viaBackup: false });
    expect(landing.status).toBe(307);
    expect(landing.headers.get('location')).toBe('/api/apps/invicta/jobs/run-g10/preview/index.html');
    expect(landing.headers.get('x-invicta-preview-state')).toBe('building');
    const page = await serveInvictaPreviewFile({
      db, userId: OWNER, runId: 'run-g10', path: ['index.html'], viaBackup: false,
    });
    expect(page.status).toBe(200);
    expect(page.headers.get('x-invicta-preview-state')).toBe('building');
    expect(await page.text()).toBe(INDEX_HTML);
  });

  it('general planned: a blob whose bytes fail verification is a 404 — never served', async () => {
    const { serveInvictaPreviewFile } = await import('@/lib/invicta/preview-serving');
    // The repository answers with different bytes than the row's
    // recorded blob identity and digest: the verified read refuses.
    stubBlobFetch10({ [HTML_SHA_10]: '<!doctype html><html><body>Forged</body></html>' });
    const db = servingDb(generalTables10());
    const page = await serveInvictaPreviewFile({
      db, userId: OWNER, runId: 'run-g10', path: ['index.html'], viaBackup: false,
    });
    expect(page.status).toBe(404);
  });

  it('general planning (no checkpoint rows yet): still a 404', async () => {
    const { serveInvictaPreviewFile } = await import('@/lib/invicta/preview-serving');
    const job: Row = { ...GENERAL_JOB_PLANNED_10, state: 'planning' };
    const db = servingDb(generalTables10(job, []));
    const page = await serveInvictaPreviewFile({
      db, userId: OWNER, runId: 'run-g10', path: ['index.html'], viaBackup: false,
    });
    expect(page.status).toBe(404);
  });
});
