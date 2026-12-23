import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  formatParisLedgerStatus,
  readParisLedgerStatus,
  type ParisLedgerDb,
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
    // questions, and the prompt forbids non-ledger repair evidence.
    expect(chatRoute).toContain("name: 'get_paris_repair_status'");
    expect(chatRoute).toContain("execTool('get_paris_repair_status'");
    expect(chatRoute).toContain('readParisLedgerStatus');
    expect(prompt).toContain('get_paris_repair_status');
    expect(prompt).toContain('say the ledger shows nothing');
    expect(prompt).toContain('Never invent repair ids');
  });
});
