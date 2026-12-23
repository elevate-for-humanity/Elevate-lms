import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  PARIS_LEDGER_NOTHING_WAITING_NOTICE,
  formatParisLedgerStatus,
  readParisLedgerStatus,
  readParisLedgerStatusWithRemedy,
  resetParisLedgerRemedyGuard,
  type ParisLedgerDb,
  type ParisLedgerRemedyDeps,
} from '@/lib/devstudio/paris-ledger-status';

type Fixture = {
  policy?: Record<string, unknown> | null;
  counts?: Record<string, number>;
  repairs?: Record<string, unknown>[];
  runs?: Record<string, unknown>[];
  failOn?: string;
};

function fixtureDb(fixture: Fixture): ParisLedgerDb {
  return {
    from(table: string) {
      const state: { countMode: boolean; status: string | null } = { countMode: false, status: null };
      const builder: Record<string, unknown> = {
        select: (_columns: string, options?: { count?: string }) => {
          if (options?.count === 'exact') state.countMode = true;
          return builder;
        },
        eq: (key: string, value: unknown) => {
          if (key === 'status') state.status = String(value);
          return builder;
        },
        order: () => builder,
        limit: () => builder,
        maybeSingle: async () =>
          fixture.failOn === table
            ? { data: null, error: new Error('read failed') }
            : { data: fixture.policy ?? null, error: null },
        then: (resolve: (value: unknown) => unknown) => {
          if (fixture.failOn === table) return resolve({ data: null, error: new Error('read failed') });
          if (state.countMode) {
            return resolve({ data: null, count: fixture.counts?.[state.status ?? ''] ?? 0, error: null });
          }
          if (table === 'paris_code_repairs') return resolve({ data: fixture.repairs ?? [], error: null });
          if (table === 'paris_execution_runs') return resolve({ data: fixture.runs ?? [], error: null });
          return resolve({ data: null, error: null });
        },
      };
      return builder;
    },
  };
}

const SEEDED_REPAIR = {
  id: '11111111-2222-4333-8444-555555555555',
  status: 'blocked',
  goal: 'Fix the failing enrollment route',
  error_code: 'PARIS_TEST_ONLY',
  workflow_run_id: 424242,
  release_sha: null,
  created_at: '2026-12-20T10:00:00.000Z',
  updated_at: '2026-12-20T11:00:00.000Z',
};
const SEEDED_RUN = {
  run_id: 424242,
  repair_id: SEEDED_REPAIR.id,
  claimed_at: '2026-12-20T10:05:00.000Z',
};

describe('PARIS ledger status (Dev Studio source of truth)', () => {
  it('reports an empty ledger as empty — no invented ids, timestamps, or errors', async () => {
    const status = await readParisLedgerStatus(fixtureDb({ policy: null, counts: {}, repairs: [], runs: [] }));
    const text = formatParisLedgerStatus(status);
    expect(text).toContain('The ledger shows NO repairs and NO execution runs');
    expect(text).toContain('queued=0');
    expect(text).toContain('verified=0');
    // Nothing in the output may look like a repair record.
    expect(text).not.toMatch(/- repair [a-f0-9-]{36}/);
    expect(text).not.toMatch(/- run \d+/);
    expect(text).not.toContain('main.py');
    expect(text).not.toContain('2023-10');
  });

  it('reports exactly the seeded ledger rows and nothing else', async () => {
    const status = await readParisLedgerStatus(
      fixtureDb({
        policy: { enabled: true, last_tick_at: '2026-12-20T09:00:00.000Z', max_daily_repairs: 3, authorized_at: '2026-10-14T21:38:35.000Z' },
        counts: { blocked: 1 },
        repairs: [SEEDED_REPAIR],
        runs: [SEEDED_RUN],
      }),
    );
    const text = formatParisLedgerStatus(status);
    expect(text).toContain(`repair ${SEEDED_REPAIR.id}`);
    expect(text).toContain('status=blocked');
    expect(text).toContain('error_code=PARIS_TEST_ONLY');
    expect(text).toContain('workflow_run_id=424242');
    expect(text).toContain('created_at=2026-12-20T10:00:00.000Z');
    expect(text).toContain('run 424242');
    expect(text).toContain('blocked=1');
    expect(text).toContain('Total repairs in ledger: 1');
    // The only UUID anywhere in the output is the seeded repair id (twice:
    // the repair line and its execution run line).
    const uuids = text.match(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/g) ?? [];
    expect(uuids).toEqual([SEEDED_REPAIR.id, SEEDED_REPAIR.id]);
  });

  it('fails loud when the ledger cannot be read instead of estimating', async () => {
    await expect(
      readParisLedgerStatus(fixtureDb({ failOn: 'paris_code_repairs' })),
    ).rejects.toThrow();
    await expect(
      readParisLedgerStatus(fixtureDb({ failOn: 'paris_execution_runs' })),
    ).rejects.toThrow();
  });

  it('regression: the Dev Studio chat path carries no fabricated advisory evidence', () => {
    const root = process.cwd();
    const chatRoute = readFileSync(
      path.join(root, 'apps/admin/app/api/admin/dev-studio/chat/route.ts'),
      'utf8',
    );
    const prompt = readFileSync(path.join(root, 'lib/platform/admin-ai-assistant.ts'), 'utf8');
    const ledger = readFileSync(path.join(root, 'lib/devstudio/paris-ledger-status.ts'), 'utf8');

    for (const source of [chatRoute, prompt, ledger]) {
      expect(source).not.toContain('main.py');
      expect(source).not.toContain('2023-10');
    }
    // The ledger tool is registered, auto-collected for PARIS/repair
    // questions, and wired to the remedy-aware reader.
    expect(chatRoute).toContain("name: 'get_paris_repair_status'");
    expect(chatRoute).toContain("execTool('get_paris_repair_status'");
    expect(chatRoute).toContain('readParisLedgerStatusWithRemedy');
    // Owner directive (Dec 23, 2026): the stated behavior is fix-first,
    // not prohibition-first — the prompt rule directs fixing and treats
    // nothing-waiting as a non-event. The earlier prohibition headline
    // must not come back as the stated behavior.
    expect(prompt).toContain('get_paris_repair_status');
    expect(prompt).toContain('enforced to fix');
    expect(prompt).toContain('fix action taken');
    expect(prompt).toContain('non-event');
    expect(prompt).not.toContain('Never invent repair ids');
    expect(ledger).toContain('triggerParisLedgerRemedy');
    expect(ledger).toContain('PARIS_LEDGER_NOTHING_WAITING_NOTICE');
  });
});

const NOW = Date.parse('2026-12-23T15:00:00.000Z');
const QUEUED_REPAIR = {
  id: '22222222-3333-4444-8555-666666666666',
  status: 'queued',
  goal: 'Repair the broken storefront route',
  error_code: null,
  workflow_run_id: null,
  release_sha: null,
  created_at: '2026-12-21T08:00:00.000Z',
  updated_at: '2026-12-21T08:00:00.000Z',
};
const VERIFIED_REPAIR = {
  ...QUEUED_REPAIR,
  id: '33333333-4444-4555-8666-777777777777',
  status: 'verified',
};

function remedyDeps(overrides: Partial<ParisLedgerRemedyDeps> = {}): {
  deps: ParisLedgerRemedyDeps;
  dispatch: ReturnType<typeof vi.fn>;
  drain: ReturnType<typeof vi.fn>;
} {
  const dispatch = vi.fn(async () => ({ workflow: 'paris-code-repair.yml' }));
  const drain = vi.fn();
  return {
    deps: { dispatchMonitorTick: dispatch, fireQueueDrain: drain, now: () => NOW, ...overrides },
    dispatch,
    drain,
  };
}

describe('PARIS ledger remedy (empty ledger gets fixed, not reported)', () => {
  beforeEach(() => {
    resetParisLedgerRemedyGuard();
  });

  it('diseased pattern: waiting work + no execution runs triggers the remedy exactly once and reports state + fix action', async () => {
    const db = fixtureDb({
      policy: {
        enabled: true,
        last_tick_at: '2026-12-20T09:00:00.000Z',
        max_daily_repairs: 3,
        authorized_at: '2026-10-14T21:38:35.000Z',
      },
      counts: { queued: 129, blocked: 115 },
      repairs: [SEEDED_REPAIR, QUEUED_REPAIR],
      runs: [],
    });
    const { deps, dispatch, drain } = remedyDeps();

    const first = await readParisLedgerStatusWithRemedy(db, 10, deps);
    expect(first).toContain('Total repairs in ledger: 244');
    expect(first).toContain('FIX ACTION TAKEN');
    expect(first).toContain('244 repairs are waiting (queued=129, blocked=115)');
    expect(first).toContain('paris_execution_runs has NO recorded runs');
    expect(first).toContain('paris-code-repair.yml');
    expect(first).toContain('agent-queue drain trigger');
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(drain).toHaveBeenCalledTimes(1);
    // No fabricated facts in the remedy output either: the only UUIDs
    // present are the two seeded repair ids (repair lines + run-less).
    const uuids = new Set(first.match(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/g) ?? []);
    expect(uuids).toEqual(new Set([SEEDED_REPAIR.id, QUEUED_REPAIR.id]));
    expect(first).not.toContain('main.py');
    expect(first).not.toContain('2023-10');

    // A second read inside the refire window reports the remedy as
    // already in motion instead of firing again.
    const second = await readParisLedgerStatusWithRemedy(db, 10, deps);
    expect(second).toContain('FIX ACTION ALREADY IN MOTION');
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(drain).toHaveBeenCalledTimes(1);
  });

  it('diseased pattern via the stale-tick leg alone (runs exist, tick stopped completing)', async () => {
    const db = fixtureDb({
      policy: {
        enabled: true,
        last_tick_at: '2026-12-23T13:00:00.000Z',
        max_daily_repairs: 3,
        authorized_at: '2026-10-14T21:38:35.000Z',
      },
      counts: { queued: 3 },
      repairs: [QUEUED_REPAIR],
      runs: [SEEDED_RUN],
    });
    const { deps, dispatch } = remedyDeps();
    const text = await readParisLedgerStatusWithRemedy(db, 10, deps);
    expect(text).toContain('FIX ACTION TAKEN');
    expect(text).toContain('last_tick_at=2026-12-23T13:00:00.000Z is stale');
    expect(text).not.toContain('paris_execution_runs has NO recorded runs');
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('waiting work with fresh execution activity is a working system: factual state, no remedy', async () => {
    const db = fixtureDb({
      policy: {
        enabled: true,
        last_tick_at: '2026-12-23T14:55:00.000Z',
        max_daily_repairs: 3,
        authorized_at: '2026-10-14T21:38:35.000Z',
      },
      counts: { queued: 3 },
      repairs: [QUEUED_REPAIR],
      runs: [SEEDED_RUN],
    });
    const { deps, dispatch, drain } = remedyDeps();
    const text = await readParisLedgerStatusWithRemedy(db, 10, deps);
    expect(text).toContain('Total repairs in ledger: 3');
    expect(text).not.toContain('FIX ACTION');
    expect(dispatch).not.toHaveBeenCalled();
    expect(drain).not.toHaveBeenCalled();
  });

  it('nothing waiting is silence: an empty ledger produces no report and no trigger', async () => {
    const db = fixtureDb({ policy: null, counts: {}, repairs: [], runs: [] });
    const { deps, dispatch, drain } = remedyDeps();
    const text = await readParisLedgerStatusWithRemedy(db, 10, deps);
    expect(text).toBe(PARIS_LEDGER_NOTHING_WAITING_NOTICE);
    expect(text).toContain('non-event');
    // No generated report out of the empty state.
    expect(text).not.toContain('The ledger shows NO repairs');
    expect(text).not.toContain('Repair counts by status');
    expect(text).not.toContain('FIX ACTION');
    expect(dispatch).not.toHaveBeenCalled();
    expect(drain).not.toHaveBeenCalled();
  });

  it('nothing waiting but completed history exists: factual state for a direct question, no remedy', async () => {
    const db = fixtureDb({
      policy: {
        enabled: true,
        last_tick_at: '2026-12-23T14:55:00.000Z',
        max_daily_repairs: 3,
        authorized_at: '2026-10-14T21:38:35.000Z',
      },
      counts: { verified: 2 },
      repairs: [VERIFIED_REPAIR, { ...VERIFIED_REPAIR, id: SEEDED_REPAIR.id }],
      runs: [SEEDED_RUN],
    });
    const { deps, dispatch, drain } = remedyDeps();
    const text = await readParisLedgerStatusWithRemedy(db, 10, deps);
    expect(text).toContain('Total repairs in ledger: 2');
    expect(text).toContain('verified=2');
    expect(text).not.toContain('FIX ACTION');
    expect(dispatch).not.toHaveBeenCalled();
    expect(drain).not.toHaveBeenCalled();
  });

  it('a failed dispatch is reported as attempted, never as success, and does not wedge the guard', async () => {
    const db = fixtureDb({
      policy: {
        enabled: true,
        last_tick_at: '2026-12-20T09:00:00.000Z',
        max_daily_repairs: 3,
        authorized_at: '2026-10-14T21:38:35.000Z',
      },
      counts: { queued: 5 },
      repairs: [QUEUED_REPAIR],
      runs: [],
    });
    const failing = vi.fn(async () => {
      throw new Error('GitHub App credentials are not configured');
    });
    const { deps, drain } = remedyDeps({ dispatchMonitorTick: failing });
    const first = await readParisLedgerStatusWithRemedy(db, 10, deps);
    expect(first).toContain('FIX ACTION ATTEMPTED');
    expect(first).toContain('GitHub App credentials are not configured');
    expect(first).toContain('nothing was dispatched');
    expect(failing).toHaveBeenCalledTimes(1);
    expect(drain).toHaveBeenCalledTimes(1);

    // The failed trigger did not mark the remedy as in motion: the next
    // read retries, and a working dispatch then reports FIX ACTION TAKEN.
    const working = remedyDeps();
    const second = await readParisLedgerStatusWithRemedy(db, 10, working.deps);
    expect(second).toContain('FIX ACTION TAKEN');
    expect(working.dispatch).toHaveBeenCalledTimes(1);
  });
});
