// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  archiveInvictaSpace,
  attachRunToGoal,
  attachRunToSpace,
  createInvictaGoal,
  createInvictaSpace,
  detachRunFromGoal,
  detachRunFromSpace,
  getInvictaGoal,
  getInvictaSpace,
  getRunSummaries,
  listChatMessages,
  listGoalRuns,
  listInvictaFeed,
  listInvictaGoals,
  listInvictaIdeas,
  listInvictaLibrary,
  listInvictaSpaces,
  listSpaceRuns,
  recordChatMessage,
  recordIdeaAction,
  updateInvictaGoal,
  updateInvictaSpace,
} from '@/lib/invicta/hub';

/**
 * Invicta hub — behavior contract (Dec 24, 2026).
 *
 * Spaces, goals, chat, library, feed and ideas, exercised against an
 * in-memory Supabase fake (pattern: tests/unit/invicta-provisioning.test.ts,
 * extended with order/limit/in/gte/lt/delete and unique-violation errors).
 *
 * The fake enforces NOTHING itself — no row-level security, no scoping.
 * Every query the hub makes could physically see every user's rows, so
 * isolation in these tests is proven to come from hub.ts's own scoping:
 * two users (A and B) are seeded throughout, and every list/read for B
 * must exclude A's data.
 */

type Row = Record<string, any>;

/** Unique constraints the fake reports violations for (Postgres 23505). */
const UNIQUE_CONSTRAINTS: Record<string, string[][]> = {
  invicta_space_runs: [['space_id', 'run_id']],
  invicta_goal_runs: [['goal_id', 'run_id']],
  invicta_idea_actions: [['user_id', 'idea_key']],
};

interface FakeState {
  counter: number;
  lastTimestampMs: number;
}

class FakeQuery {
  private filters: Array<(row: Row) => boolean> = [];
  private sorts: Array<{ column: string; ascending: boolean }> = [];
  private limitCount: number | null = null;
  private op: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select';
  private payload: Row | Row[] | null = null;
  private executed: { rows: Row[]; error: Row | null } | null = null;

  constructor(
    private store: Map<string, Row[]>,
    private state: FakeState,
    private table: string,
  ) {}

  select() {
    return this;
  }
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
    this.filters.push((row) =>
      value == null ? row[column] == null : row[column] === value,
    );
    return this;
  }
  neq(column: string, value: unknown) {
    this.filters.push((row) => row[column] !== value);
    return this;
  }
  in(column: string, values: unknown[]) {
    this.filters.push((row) => values.includes(row[column]));
    return this;
  }
  gte(column: string, value: unknown) {
    this.filters.push((row) => row[column] != null && (row[column] as any) >= (value as any));
    return this;
  }
  gt(column: string, value: unknown) {
    this.filters.push((row) => row[column] != null && (row[column] as any) > (value as any));
    return this;
  }
  lt(column: string, value: unknown) {
    this.filters.push((row) => row[column] != null && (row[column] as any) < (value as any));
    return this;
  }
  lte(column: string, value: unknown) {
    this.filters.push((row) => row[column] != null && (row[column] as any) <= (value as any));
    return this;
  }
  is(column: string, value: unknown) {
    this.filters.push((row) => (value == null ? row[column] == null : row[column] === value));
    return this;
  }
  contains(column: string, value: Row) {
    this.filters.push((row) => {
      const target = row[column];
      if (target == null || typeof target !== 'object') return false;
      return Object.entries(value).every(([k, v]) => target[k] === v);
    });
    return this;
  }
  order(column: string, options: { ascending?: boolean } = {}) {
    this.sorts.push({ column, ascending: options.ascending !== false });
    return this;
  }
  limit(count: number) {
    this.limitCount = count;
    return this;
  }
  range(from: number, to: number) {
    this.filters = this.filters; // range is applied in execute via slice bookkeeping below
    this.rangeFrom = from;
    this.rangeTo = to;
    return this;
  }
  private rangeFrom: number | null = null;
  private rangeTo: number | null = null;
  insert(payload: Row | Row[]) {
    this.op = 'insert';
    this.payload = payload;
    return this;
  }
  upsert(payload: Row | Row[]) {
    this.op = 'upsert';
    this.payload = payload;
    return this;
  }
  update(payload: Row) {
    this.op = 'update';
    this.payload = payload;
    return this;
  }
  delete() {
    this.op = 'delete';
    return this;
  }
  throwOnError() {
    return this;
  }

  private nextTimestamp(): string {
    const now = Date.now();
    this.state.lastTimestampMs = Math.max(now, this.state.lastTimestampMs + 1);
    return new Date(this.state.lastTimestampMs).toISOString();
  }

  private uniqueViolation(rows: Row[], candidate: Row): Row | null {
    for (const columns of UNIQUE_CONSTRAINTS[this.table] ?? []) {
      const clash = rows.some((row) => columns.every((c) => row[c] === candidate[c]));
      if (clash) {
        return {
          code: '23505',
          message: `duplicate key value violates unique constraint "${this.table}_${columns.join('_')}_key"`,
          details: `Key (${columns.join(', ')})=(${columns.map((c) => String(candidate[c])).join(', ')}) already exists.`,
        };
      }
    }
    return null;
  }

  private execute(): { rows: Row[]; error: Row | null } {
    if (this.executed) return this.executed;
    const rows = this.store.get(this.table) ?? [];

    if (this.op === 'insert' || this.op === 'upsert') {
      const payloads = Array.isArray(this.payload) ? this.payload : [this.payload as Row];
      const inserted: Row[] = [];
      for (const payload of payloads) {
        const violation = this.uniqueViolation(rows, payload);
        if (violation) {
          if (this.op === 'upsert') {
            // Merge into the conflicting row instead of erroring.
            const columns = (UNIQUE_CONSTRAINTS[this.table] ?? []).find((cols) =>
              rows.some((row) => cols.every((c) => row[c] === payload[c])),
            );
            const existing = columns
              ? rows.find((row) => columns.every((c) => row[c] === payload[c]))
              : undefined;
            if (existing) {
              Object.assign(existing, payload);
              inserted.push(existing);
              continue;
            }
          }
          this.executed = { rows: [], error: violation };
          return this.executed;
        }
        const stamp = this.nextTimestamp();
        const row: Row = {
          id: `${this.table}-${++this.state.counter}`,
          created_at: stamp,
          updated_at: stamp,
          ...payload,
        };
        rows.push(row);
        inserted.push(row);
      }
      this.store.set(this.table, rows);
      this.executed = { rows: inserted, error: null };
      return this.executed;
    }

    const matched = rows.filter((row) => this.filters.every((f) => f(row)));

    if (this.op === 'update') {
      matched.forEach((row) => Object.assign(row, this.payload));
      this.executed = { rows: matched, error: null };
      return this.executed;
    }

    if (this.op === 'delete') {
      const kept = rows.filter((row) => !matched.includes(row));
      this.store.set(this.table, kept);
      this.executed = { rows: matched, error: null };
      return this.executed;
    }

    let result = [...matched];
    for (const sort of [...this.sorts].reverse()) {
      result.sort((a, b) => {
        const av = a[sort.column];
        const bv = b[sort.column];
        if (av == null && bv == null) return 0;
        if (av == null) return sort.ascending ? 1 : -1;
        if (bv == null) return sort.ascending ? -1 : 1;
        const cmp = av < bv ? -1 : av > bv ? 1 : 0;
        return sort.ascending ? cmp : -cmp;
      });
    }
    if (this.rangeFrom != null && this.rangeTo != null) {
      result = result.slice(this.rangeFrom, this.rangeTo + 1);
    }
    if (this.limitCount != null) {
      result = result.slice(0, this.limitCount);
    }
    this.executed = { rows: result, error: null };
    return this.executed;
  }

  async maybeSingle() {
    const { rows, error } = this.execute();
    if (error) return { data: null, error };
    return { data: rows[0] ?? null, error: null };
  }
  async single() {
    const { rows, error } = this.execute();
    if (error) return { data: null, error };
    return { data: rows[0] ?? null, error: null };
  }
  then(
    resolve: (value: { data: Row[] | null; error: Row | null }) => void,
    reject: (e: unknown) => void,
  ) {
    try {
      const { rows, error } = this.execute();
      resolve(error ? { data: null, error } : { data: rows, error: null });
    } catch (e) {
      reject(e);
    }
  }
}

function makeFakeDb(seed: Record<string, Row[]> = {}) {
  const store = new Map<string, Row[]>(Object.entries(seed));
  const state: FakeState = { counter: 0, lastTimestampMs: 0 };
  const db: any = {
    store,
    from(table: string) {
      return new FakeQuery(store, state, table);
    },
  };
  return db;
}

// ─── Fixtures ───────────────────────────────────────────────────────────────

const A = 'user-a';
const B = 'user-b';

let runSeq = 0;
function seedRun(overrides: Row = {}): Row {
  runSeq += 1;
  return {
    id: `run-${runSeq}`,
    user_id: A,
    context: {invicta_execution_kind: 'candidate_patch'},
    goal: `Run goal ${runSeq}`,
    status: 'completed',
    preview_url: null,
    created_at: '2026-12-20T10:00:00.000Z',
    completed_at: '2026-12-20T11:00:00.000Z',
    updated_at: '2026-12-20T11:00:00.000Z',
    failure: null,
    ...overrides,
  };
}

function seedStep(runId: string, status: string, n: number): Row {
  return { id: `${runId}-step-${n}`, run_id: runId, status };
}

function seedSubmittedEvent(runId: string, jobKind: string): Row {
  return {
    id: `${runId}-submitted`,
    run_id: runId,
    event_type: 'invicta.job.submitted',
    payload: { job_kind: jobKind },
    created_at: '2026-12-20T10:00:00.000Z',
  };
}

function seedWorkspace(userId: string, overrides: Row = {}): Row {
  return {
    id: `workspace-${userId}`,
    user_id: userId,
    status: 'ready',
    github_connected: true,
    github_repo_full_name: 'customer/invicta-workspace',
    github_repo_url: 'https://github.com/customer/invicta-workspace',
    supabase_connected: true,
    supabase_project_ref: 'abcdefghijklmnopqrst',
    supabase_project_name: 'invicta-workspace',
    last_error: null,
    created_at: '2026-12-19T09:00:00.000Z',
    updated_at: '2026-12-19T09:00:00.000Z',
    ...overrides,
  };
}

function seedWallet(userId: string, balance: number): Row {
  return { user_id: userId, app_slug: 'invicta', balance };
}

function seedLedger(userId: string, overrides: Row = {}): Row {
  return {
    id: `ledger-${userId}-${Math.random().toString(36).slice(2, 8)}`,
    user_id: userId,
    app_slug: 'invicta',
    operation: 'grant',
    credits_delta: 100,
    balance_after: 100,
    source: 'purchase',
    metadata: {},
    created_at: '2026-12-20T12:00:00.000Z',
    ...overrides,
  };
}

// ─── 1. Spaces ──────────────────────────────────────────────────────────────

describe('spaces — CRUD, scoping, archive', () => {
  it('creates, lists newest-first with runCount 0, and isolates users', async () => {
    const db = makeFakeDb();
    const first = await createInvictaSpace(db, A, { name: 'Alpha Space', description: 'first' });
    const second = await createInvictaSpace(db, A, { name: 'Beta Space' });

    expect(first).toMatchObject({ user_id: A, name: 'Alpha Space', description: 'first' });
    expect(second.user_id).toBe(A);

    const listA = await listInvictaSpaces(db, A);
    expect(listA).toHaveLength(2);
    expect(listA.map((s) => s.id)).toEqual([second.id, first.id]); // newest first
    expect(listA.every((s) => s.runCount === 0)).toBe(true);

    expect(await listInvictaSpaces(db, B)).toEqual([]);
  });

  it('get/update/archive are owner-scoped', async () => {
    const db = makeFakeDb();
    const space = await createInvictaSpace(db, A, { name: 'Alpha Space' });

    expect(await getInvictaSpace(db, B, space.id)).toBeNull();
    expect(await getInvictaSpace(db, A, space.id)).toMatchObject({ id: space.id, name: 'Alpha Space' });

    expect(await updateInvictaSpace(db, B, space.id, { name: 'x' })).toBeNull();
    expect(await getInvictaSpace(db, A, space.id)).toMatchObject({ name: 'Alpha Space' });

    const updated = await updateInvictaSpace(db, A, space.id, { name: 'Renamed' });
    expect(updated).toMatchObject({ id: space.id, name: 'Renamed' });

    expect(await archiveInvictaSpace(db, B, space.id)).toBe(false);
    expect((await listInvictaSpaces(db, A)).map((s) => s.id)).toContain(space.id);

    expect(await archiveInvictaSpace(db, A, space.id)).toBe(true);
    expect(await listInvictaSpaces(db, A)).toEqual([]);
  });
});

// ─── 2. Space runs ──────────────────────────────────────────────────────────

describe('space runs — attach/detach/list with run summaries', () => {
  it('attaches idempotently, rejects foreign runs/spaces, summarizes steps + kind', async () => {
    const aRun = seedRun({ id: 'run-a-1', user_id: A, goal: 'Build the landing page', status: 'completed' });
    const bRun = seedRun({ id: 'run-b-1', user_id: B, goal: 'B secret run' });
    const db = makeFakeDb({
      studio_runs: [aRun, bRun],
      studio_run_steps: [
        seedStep(aRun.id, 'verified', 1),
        seedStep(aRun.id, 'verified', 2),
        seedStep(aRun.id, 'pending', 3),
      ],
      studio_run_events: [seedSubmittedEvent(aRun.id, 'browser')],
    });
    const space = await createInvictaSpace(db, A, { name: 'Space One' });

    expect(await attachRunToSpace(db, A, space.id, aRun.id)).toEqual({ attached: true });
    // Duplicate attach is a no-op success — no throw, no duplicate row.
    expect(await attachRunToSpace(db, A, space.id, aRun.id)).toEqual({ attached: true });
    expect(db.store.get('invicta_space_runs')).toHaveLength(1);

    expect(await attachRunToSpace(db, A, space.id, bRun.id)).toEqual({
      attached: false,
      reason: 'run_not_found',
    });
    expect(await attachRunToSpace(db, B, space.id, aRun.id)).toEqual({
      attached: false,
      reason: 'space_not_found',
    });

    const runs = await listSpaceRuns(db, A, space.id);
    expect(runs).toHaveLength(1);
    expect(runs![0]).toMatchObject({
      id: aRun.id,
      goal: 'Build the landing page',
      status: 'completed',
      kind: 'browser',
      steps: { total: 3, completed: 2 },
    });

    const spaces = await listInvictaSpaces(db, A);
    expect(spaces.find((s) => s.id === space.id)?.runCount).toBe(1);

    expect(await listSpaceRuns(db, B, space.id)).toBeNull();

    expect(await detachRunFromSpace(db, A, space.id, aRun.id)).toBe(true);
    expect(await listSpaceRuns(db, A, space.id)).toEqual([]);
  });
});

// ─── 3. Goals ───────────────────────────────────────────────────────────────

describe('goals — create with space check, progress, run attach', () => {
  it('throws SPACE_NOT_FOUND for an unowned spaceId and tracks run progress', async () => {
    const completedRun = seedRun({ id: 'run-a-done', user_id: A, status: 'completed' });
    const executingRun = seedRun({
      id: 'run-a-live',
      user_id: A,
      status: 'executing',
      completed_at: null,
    });
    const bRun = seedRun({ id: 'run-b-1', user_id: B });
    const db = makeFakeDb({ studio_runs: [completedRun, executingRun, bRun] });

    const aSpace = await createInvictaSpace(db, A, { name: 'A Space' });
    const bSpace = await createInvictaSpace(db, B, { name: 'B Space' });

    await expect(
      createInvictaGoal(db, A, { title: 'Bad goal', spaceId: bSpace.id }),
    ).rejects.toThrow('SPACE_NOT_FOUND');

    const goal = await createInvictaGoal(db, A, {
      title: 'Ship the hub',
      detail: 'All of it',
      spaceId: aSpace.id,
    });
    expect(goal).toMatchObject({ user_id: A, title: 'Ship the hub', space_id: aSpace.id });

    expect(await getInvictaGoal(db, B, goal.id)).toBeNull();
    expect(await updateInvictaGoal(db, B, goal.id, { title: 'x' })).toBeNull();
    expect(await getInvictaGoal(db, A, goal.id)).toMatchObject({ title: 'Ship the hub' });

    expect(await attachRunToGoal(db, A, goal.id, completedRun.id)).toEqual({ attached: true });
    expect(await attachRunToGoal(db, A, goal.id, executingRun.id)).toEqual({ attached: true });
    expect(await attachRunToGoal(db, A, goal.id, completedRun.id)).toEqual({ attached: true });
    expect(await attachRunToGoal(db, A, goal.id, bRun.id)).toEqual({
      attached: false,
      reason: 'run_not_found',
    });
    expect(await attachRunToGoal(db, B, goal.id, completedRun.id)).toEqual({
      attached: false,
      reason: 'goal_not_found',
    });

    const goalsA = await listInvictaGoals(db, A);
    expect(goalsA).toHaveLength(1);
    expect(goalsA[0].progress).toEqual({ total: 2, completed: 1 });
    expect(await listInvictaGoals(db, B)).toEqual([]);

    const goalRuns = await listGoalRuns(db, A, goal.id);
    expect(goalRuns?.map((r) => r.id).sort()).toEqual([completedRun.id, executingRun.id].sort());
    expect(await listGoalRuns(db, B, goal.id)).toBeNull();

    expect(await detachRunFromGoal(db, A, goal.id, executingRun.id)).toBe(true);
    const after = await listInvictaGoals(db, A);
    expect(after[0].progress).toEqual({ total: 1, completed: 1 });
  });
});

// ─── 4. Chat ────────────────────────────────────────────────────────────────

describe('chat — record + list oldest-first, per user', () => {
  it('returns only the caller’s messages in oldest-first order', async () => {
    const aRun = seedRun({ id: 'run-a-chat', user_id: A });
    const db = makeFakeDb({ studio_runs: [aRun] });

    const first = await recordChatMessage(db, A, { role: 'customer', body: 'Hello, build me a site' });
    const second = await recordChatMessage(db, A, {
      role: 'studio',
      body: 'On it — run started',
      runId: aRun.id,
    });
    await recordChatMessage(db, B, { role: 'customer', body: 'B private message' });

    expect(first).toMatchObject({ user_id: A, role: 'customer', body: 'Hello, build me a site' });
    expect(second).toMatchObject({ user_id: A, role: 'studio', run_id: aRun.id });

    const listA = await listChatMessages(db, A);
    expect(listA.map((m) => m.body)).toEqual(['Hello, build me a site', 'On it — run started']);

    const listB = await listChatMessages(db, B);
    expect(listB.map((m) => m.body)).toEqual(['B private message']);
  });
});

// ─── 5. Library ─────────────────────────────────────────────────────────────

describe('library — artifacts + previews, q and space filters, isolation', () => {
  it('lists only the caller’s artifacts and preview items, filtered', async () => {
    const aRun1 = seedRun({
      id: 'run-a-1',
      user_id: A,
      goal: 'Alpha site',
      preview_url: 'https://preview.example/alpha',
    });
    const aRun2 = seedRun({ id: 'run-a-2', user_id: A, goal: 'Beta site', preview_url: null });
    const bRun = seedRun({ id: 'run-b-1', user_id: B, goal: 'B site', preview_url: 'https://preview.example/b' });
    const db = makeFakeDb({
      studio_runs: [aRun1, aRun2, bRun],
      studio_run_artifacts: [
        {
          id: 'art-a-1',
          run_id: aRun1.id,
          name: 'Alpha logo',
          artifact_type: 'image',
          status: 'ready',
          uri: 'https://files.example/alpha-logo.png',
          created_at: '2026-12-20T11:05:00.000Z',
        },
        {
          id: 'art-a-2',
          run_id: aRun2.id,
          name: 'Beta logo',
          artifact_type: 'image',
          status: 'ready',
          uri: 'https://files.example/beta-logo.png',
          created_at: '2026-12-20T11:06:00.000Z',
        },
        {
          id: 'art-b-1',
          run_id: bRun.id,
          name: 'Alpha logo',
          artifact_type: 'image',
          status: 'ready',
          uri: 'https://files.example/b-logo.png',
          created_at: '2026-12-20T11:07:00.000Z',
        },
      ],
    });

    const all = await listInvictaLibrary(db, A, {});
    const artifactIds = all.filter((i) => i.kind === 'artifact').map((i) => i.id).sort();
    expect(artifactIds).toEqual(['art-a-1', 'art-a-2']);
    expect(all.every((i) => i.runId === aRun1.id || i.runId === aRun2.id)).toBe(true);
    expect(all.find((i) => i.id === 'art-a-1')).toMatchObject({
      kind: 'artifact',
      name: 'Alpha logo',
      artifactType: 'image',
      status: 'ready',
      uri: 'https://files.example/alpha-logo.png',
      runId: aRun1.id,
      runGoal: 'Alpha site',
    });
    const previews = all.filter((i) => i.kind === 'preview');
    expect(previews).toHaveLength(1);
    expect(previews[0]).toMatchObject({ runId: aRun1.id, uri: 'https://preview.example/alpha' });

    const filtered = await listInvictaLibrary(db, A, { q: 'Alpha logo' });
    expect(filtered.map((i) => i.id)).toContain('art-a-1');
    expect(filtered.map((i) => i.id)).not.toContain('art-a-2');
    expect(
      filtered.filter((i) => i.kind === 'artifact').every((i) => i.name.includes('Alpha logo')),
    ).toBe(true);

    const space = await createInvictaSpace(db, A, { name: 'Alpha Space' });
    await attachRunToSpace(db, A, space.id, aRun1.id);
    const inSpace = await listInvictaLibrary(db, A, { spaceId: space.id });
    expect(inSpace.length).toBeGreaterThan(0);
    expect(inSpace.every((i) => i.runId === aRun1.id)).toBe(true);
    expect(inSpace.map((i) => i.id)).not.toContain('art-a-2');

    const listB = await listInvictaLibrary(db, B, {});
    expect(listB.map((i) => i.id)).not.toContain('art-a-1');
    expect(listB.map((i) => i.id)).not.toContain('art-a-2');
    expect(listB.every((i) => i.runId === bRun.id)).toBe(true);
  });
});

// ─── 6. Feed ────────────────────────────────────────────────────────────────

describe('feed — jobs, credits, provisioning; sorted desc; isolated', () => {
  it('builds A’s feed from A’s runs, ledger and provisioning events only', async () => {
    const aDone = seedRun({
      id: 'run-a-done',
      user_id: A,
      goal: 'A finished job',
      status: 'completed',
      created_at: '2026-12-20T10:00:00.000Z',
      completed_at: '2026-12-20T11:00:00.000Z',
    });
    const aFailed = seedRun({
      id: 'run-a-failed',
      user_id: A,
      goal: 'A broken job',
      status: 'failed',
      created_at: '2026-12-20T09:00:00.000Z',
      completed_at: '2026-12-20T09:30:00.000Z',
      failure: 'Boom',
    });
    const bDone = seedRun({
      id: 'run-b-done',
      user_id: B,
      goal: 'B finished job',
      status: 'completed',
      created_at: '2026-12-20T10:30:00.000Z',
      completed_at: '2026-12-20T11:30:00.000Z',
    });
    const db = makeFakeDb({
      studio_runs: [aDone, aFailed, bDone],
      user_app_credit_ledger: [
        seedLedger(A, {
          id: 'ledger-a-grant',
          operation: 'grant',
          credits_delta: 500,
          balance_after: 500,
          source: 'purchase',
          created_at: '2026-12-20T12:00:00.000Z',
        }),
        seedLedger(A, {
          id: 'ledger-a-charge',
          operation: 'studio_job',
          credits_delta: -25,
          balance_after: 475,
          source: 'studio',
          created_at: '2026-12-20T13:00:00.000Z',
        }),
        seedLedger(B, {
          id: 'ledger-b-grant',
          operation: 'grant',
          credits_delta: 500,
          balance_after: 500,
          created_at: '2026-12-20T12:30:00.000Z',
        }),
      ],
      invicta_provisioning_events: [
        {
          id: 'prov-a-1',
          user_id: A,
          step: 'workspace',
          status: 'succeeded',
          detail: {},
          created_at: '2026-12-20T08:00:00.000Z',
        },
      ],
    });

    const feedA = await listInvictaFeed(db, A);
    expect(feedA.find((i) => i.kind === 'job_started' && i.runId === aDone.id)).toBeDefined();
    expect(feedA.find((i) => i.kind === 'job_completed' && i.runId === aDone.id)).toBeDefined();
    expect(feedA.find((i) => i.kind === 'job_failed' && i.runId === aFailed.id)).toBeDefined();
    expect(feedA.filter((i) => i.kind === 'credit')).toHaveLength(2);
    expect(feedA.filter((i) => i.kind === 'provisioning')).toHaveLength(1);
    expect(feedA.every((i) => i.runId !== bDone.id)).toBe(true);
    expect(
      feedA.some(
        (i) => i.title.includes('B finished job') || (i.detail ?? '').includes('B finished job'),
      ),
    ).toBe(false);

    const ats = feedA.map((i) => i.at);
    expect(ats).toEqual([...ats].sort().reverse()); // newest first

    const feedB = await listInvictaFeed(db, B);
    expect(feedB.length).toBeGreaterThan(0);
    expect(feedB.every((i) => i.runId == null || i.runId === bDone.id)).toBe(true);
    expect(feedB.filter((i) => i.kind === 'credit')).toHaveLength(1);
    expect(feedB.find((i) => i.kind === 'job_completed' && i.runId === bDone.id)).toBeDefined();
    expect(feedB.some((i) => i.runId === aDone.id || i.runId === aFailed.id)).toBe(false);
  });
});

// ─── 7. Ideas ───────────────────────────────────────────────────────────────

describe('ideas — workspace, failed runs, goals, credits, dismissal, isolation', () => {
  it('(a) no workspace row → first idea is connect-workspace', async () => {
    const db = makeFakeDb();
    const ideas = await listInvictaIdeas(db, A);
    expect(ideas.length).toBeGreaterThan(0);
    expect(ideas[0].key).toBe('connect-workspace');
  });

  it('(b) failed run → failed-run idea with a job action; dismissal removes it', async () => {
    const failedRun = seedRun({
      id: 'run-a-failed',
      user_id: A,
      goal: 'Fix the login bug',
      status: 'failed',
      failure: 'Boom',
    });
    const db = makeFakeDb({
      studio_runs: [failedRun],
      invicta_customer_workspaces: [seedWorkspace(A)],
      user_app_credit_wallets: [seedWallet(A, 500)],
    });

    const ideas = await listInvictaIdeas(db, A);
    const idea = ideas.find((i) => i.key === `failed-run:${failedRun.id}`);
    expect(idea).toBeDefined();
    expect(idea!.action.type).toBe('job');
    if (idea!.action.type === 'job') {
      expect(idea!.action.goal).toContain('Fix the login bug');
    }

    await recordIdeaAction(db, A, `failed-run:${failedRun.id}`, 'dismissed');
    const after = await listInvictaIdeas(db, A);
    expect(after.find((i) => i.key === `failed-run:${failedRun.id}`)).toBeUndefined();
  });

  it('(c) active goal with no runs → goal-start idea carrying the goalId', async () => {
    // Seeded as a stored row (status 'active' is the DB default on insert).
    const goal = {
      id: 'goal-a-1',
      user_id: A,
      title: 'Launch the store',
      detail: null,
      target_date: null,
      status: 'active',
      space_id: null,
      created_at: '2026-12-20T09:00:00.000Z',
      updated_at: '2026-12-20T09:00:00.000Z',
    };
    const db = makeFakeDb({
      invicta_customer_workspaces: [seedWorkspace(A)],
      user_app_credit_wallets: [seedWallet(A, 500)],
      invicta_goals: [goal],
    });

    const ideas = await listInvictaIdeas(db, A);
    const idea = ideas.find((i) => i.key === `goal-start:${goal.id}`);
    expect(idea).toBeDefined();
    expect(idea!.action.type).toBe('job');
    if (idea!.action.type === 'job') {
      expect(idea!.action.goalId).toBe(goal.id);
    }
  });

  it('(d) B sees no failed-run / goal-start ideas from A’s data', async () => {
    const failedRun = seedRun({ id: 'run-a-failed', user_id: A, status: 'failed', failure: 'Boom' });
    const aGoal = {
      id: 'goal-a-1',
      user_id: A,
      title: 'A only goal',
      detail: null,
      target_date: null,
      status: 'active',
      space_id: null,
      created_at: '2026-12-20T09:00:00.000Z',
      updated_at: '2026-12-20T09:00:00.000Z',
    };
    const db = makeFakeDb({
      studio_runs: [failedRun],
      invicta_customer_workspaces: [seedWorkspace(A), seedWorkspace(B)],
      user_app_credit_wallets: [seedWallet(A, 500), seedWallet(B, 500)],
      invicta_goals: [aGoal],
    });

    const ideasB = await listInvictaIdeas(db, B);
    expect(ideasB.some((i) => i.key.startsWith('failed-run:'))).toBe(false);
    expect(ideasB.some((i) => i.key.startsWith('goal-start:'))).toBe(false);
    expect(ideasB.some((i) => i.key.includes(failedRun.id) || i.key.includes(aGoal.id))).toBe(false);
  });

  it('(e) completed run + balance of 1 → buy-credits idea present', async () => {
    const doneRun = seedRun({ id: 'run-a-done', user_id: A, status: 'completed' });
    const db = makeFakeDb({
      studio_runs: [doneRun],
      invicta_customer_workspaces: [seedWorkspace(A)],
      user_app_credit_wallets: [seedWallet(A, 1)],
    });
    const ideas = await listInvictaIdeas(db, A);
    expect(ideas.find((i) => i.key === 'buy-credits')).toBeDefined();
  });
});

// ─── 8. getRunSummaries ─────────────────────────────────────────────────────

describe('getRunSummaries — caller-scoped map, missing ids absent', () => {
  it('returns only A’s runs when passed a mix of A, B and missing ids', async () => {
    const aRun = seedRun({
      id: 'run-a-1',
      user_id: A,
      goal: 'A summary run',
      status: 'completed',
      preview_url: 'https://preview.example/a',
    });
    const bRun = seedRun({ id: 'run-b-1', user_id: B, goal: 'B summary run' });
    const internal = seedRun({ id: 'internal-paris', user_id: A, context: { plan_id: 'internal' } });
    const waiting = seedRun({
      id: 'customer-waiting',
      user_id: A,
      context: { invicta_waiting: { reason: 'workspace_connection' } },
    });
    const general = seedRun({
      id: 'run-general-1',
      user_id: A,
      goal: 'General lane run',
      context: { invicta_execution_kind: 'general_job' },
    });
    const db = makeFakeDb({
      studio_runs: [aRun, bRun, internal, waiting, general],
      studio_run_steps: [
        seedStep(aRun.id, 'verified', 1),
        seedStep(aRun.id, 'skipped', 2),
        seedStep(aRun.id, 'pending', 3),
      ],
      studio_run_events: [seedSubmittedEvent(aRun.id, 'studio'), seedSubmittedEvent(general.id, 'studio')],
    });

    const summaries = await getRunSummaries(db, A, [aRun.id, bRun.id, internal.id, waiting.id, general.id, 'run-missing']);
    expect(summaries.size).toBe(3);
    expect(summaries.has(internal.id)).toBe(false);
    expect(summaries.has(waiting.id)).toBe(true);
    // A run executed through the general lane (invicta_execution_kind
    // 'general_job') is a customer job: it surfaces in the hub with the
    // studio kind it was submitted as.
    expect(summaries.get(general.id)).toMatchObject({
      id: general.id,
      goal: 'General lane run',
      status: 'completed',
      kind: 'studio',
    });
    expect(summaries.has(bRun.id)).toBe(false);
    expect(summaries.has('run-missing')).toBe(false);
    expect(summaries.get(aRun.id)).toMatchObject({
      id: aRun.id,
      goal: 'A summary run',
      status: 'completed',
      preview_url: 'https://preview.example/a',
      kind: 'studio',
      // 'verified' and 'skipped' both count as completed steps.
      steps: { total: 3, completed: 2 },
    });
  });

  it('surfaces a general_job run in the hub feed', async () => {
    const general = seedRun({
      id: 'run-general-feed',
      user_id: A,
      goal: 'Build the bakery site',
      status: 'completed',
      context: { invicta_execution_kind: 'general_job' },
    });
    const db = makeFakeDb({
      studio_runs: [general],
      studio_run_events: [seedSubmittedEvent(general.id, 'studio')],
    });

    const feed = await listInvictaFeed(db, A);
    const started = feed.find((item) => item.id === `run:${general.id}`);
    expect(started).toMatchObject({ kind: 'job_started', title: 'Build the bakery site', runId: general.id });
    expect(feed.some((item) => item.id === `run:${general.id}:completed`)).toBe(true);
    // The same run stays invisible to another customer.
    expect(await listInvictaFeed(db, B)).toEqual([]);
  });
});
