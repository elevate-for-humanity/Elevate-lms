// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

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
 */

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
  replayRevealedText,
  replayRevealedUnits,
  replayStageComplete,
  replayStageUnits,
  type ReplayFeedData,
} from '@/lib/invicta/replay';
import { assessStagedPage, visibleBodyText } from '@/lib/invicta/rendered-content';
import { invictaFailureFault } from '@/lib/invicta/failure-fault';
import {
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

  it('a general (connected-workspace) job derives its files from step work', async () => {
    const run: Row = {
      ...PLATFORM_RUN,
      id: 'run-g1',
      context: { invicta_execution_kind: 'general_job' },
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
    const { deps, staged } = publishDeps({ 'index.html': INDEX_HTML, 'style.css': STYLE_CSS });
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
