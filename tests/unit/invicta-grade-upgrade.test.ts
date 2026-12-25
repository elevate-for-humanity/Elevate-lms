// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/admin', () => ({
  getAdminClient: async () => null,
  requireAdminClient: async () => {
    throw new Error('requireAdminClient is not available in unit tests');
  },
}));

import {
  INVICTA_ADDENDUM_VERSION,
  INVICTA_GRADES,
} from '@/lib/invicta/addendum';
import {
  evaluateInvictaGradeUpgrade,
  INVICTA_GRADE_UPGRADE_OPERATION,
} from '@/lib/invicta/grade-upgrade';

/**
 * Invicta grade ceiling + automatic upgrade (Addendum, Dec 24, 2026).
 *
 * A stateful in-memory fake exercises the real evaluator:
 *  - consumption (ledger debits) inside the subscription's current
 *    period is metered against the grade ceiling from the addendum's
 *    grade map (Personal 60 / Pro 250 / Business 700 — the catalog's
 *    credits_monthly values);
 *  - crossing swaps the plan one tier, grants the new tier's full
 *    monthly allowance through the fulfillment grant path, and records
 *    a ledger event citing the addendum + its version;
 *  - the event row is the per-period guard: repeat evaluation no-ops;
 *  - Business (top grade) and trials never upgrade; at or below the
 *    ceiling nothing happens.
 */

type Row = Record<string, any>;

class FakeQuery {
  private filters: Array<(row: Row) => boolean> = [];
  private op: 'select' | 'insert' | 'update' = 'select';
  private payload: Row | null = null;

  constructor(
    private store: Map<string, Row[]>,
    private table: string,
  ) {}

  select() {
    return this;
  }
  eq(column: string, value: unknown) {
    this.filters.push((row) => row[column] === value);
    return this;
  }
  gte(column: string, value: unknown) {
    this.filters.push((row) => row[column] >= (value as any));
    return this;
  }
  lt(column: string, value: unknown) {
    this.filters.push((row) => row[column] < (value as any));
    return this;
  }
  contains(column: string, value: Record<string, unknown>) {
    this.filters.push((row) =>
      Object.entries(value).every(([key, v]) => row[column]?.[key] === v),
    );
    return this;
  }
  order() {
    return this;
  }
  limit() {
    return this;
  }
  update(payload: Row) {
    this.op = 'update';
    this.payload = payload;
    return this;
  }
  insert(payload: Row) {
    this.op = 'insert';
    this.payload = payload;
    return this;
  }
  private execute(): Row[] {
    const rows = this.store.get(this.table) ?? [];
    if (this.op === 'insert') {
      const row = { id: `row-${rows.length + 1}`, ...(this.payload as Row) };
      rows.push(row);
      this.store.set(this.table, rows);
      return [row];
    }
    const matched = rows.filter((row) => this.filters.every((f) => f(row)));
    if (this.op === 'update') {
      matched.forEach((row) => Object.assign(row, this.payload));
    }
    return matched;
  }
  async maybeSingle() {
    const rows = this.execute();
    return { data: rows[0] ?? null, error: null };
  }
  async single() {
    const rows = this.execute();
    return { data: rows[0] ?? null, error: null };
  }
  then(resolve: (value: { data: Row[]; error: null }) => void, reject: (e: unknown) => void) {
    try {
      resolve({ data: this.execute(), error: null });
    } catch (e) {
      reject(e);
    }
  }
}

function makeFakeDb(seed: Record<string, Row[]> = {}) {
  const store = new Map<string, Row[]>(Object.entries(seed));
  const rpcCalls: Array<{ fn: string; args: Row }> = [];
  const db: any = {
    store,
    rpcCalls,
    from(table: string) {
      return new FakeQuery(store, table);
    },
    async rpc(fn: string, args: Row) {
      rpcCalls.push({ fn, args });
      const wallets = store.get('user_app_credit_wallets') ?? [];
      const ledger = store.get('user_app_credit_ledger') ?? [];
      store.set('user_app_credit_wallets', wallets);
      store.set('user_app_credit_ledger', ledger);
      const wallet = wallets.find(
        (w) => w.user_id === args.p_user_id && w.app_slug === args.p_app_slug,
      );
      if (fn === 'grant_app_credits') {
        const existing = ledger.find(
          (row) => row.metadata?.idempotency_key === args.p_idempotency_key,
        );
        if (args.p_idempotency_key && existing) {
          return { data: wallet?.balance ?? 0, error: null };
        }
        const target =
          wallet ??
          { user_id: args.p_user_id, app_slug: args.p_app_slug, balance: 0, lifetime_granted: 0, lifetime_used: 0 };
        if (!wallet) wallets.push(target);
        target.balance += args.p_credits;
        target.lifetime_granted += args.p_credits;
        ledger.push({
          user_id: args.p_user_id,
          app_slug: args.p_app_slug,
          operation: args.p_operation,
          credits_delta: args.p_credits,
          balance_after: target.balance,
          source: args.p_source,
          created_at: PERIOD_START,
          metadata: { ...(args.p_metadata ?? {}), idempotency_key: args.p_idempotency_key },
        });
        return { data: target.balance, error: null };
      }
      return { data: null, error: { message: `unexpected rpc ${fn}` } };
    },
  };
  return db;
}

const USER = 'user-1';
const PERIOD_START = '2026-12-01T00:00:00.000Z';
const PERIOD_END = '2027-01-01T00:00:00.000Z';
const IN_PERIOD = '2026-12-15T00:00:00.000Z';

const PLAN_ROWS: Row[] = [
  { slug: 'invicta-personal', name: 'Invicta Personal', monthly_price: 20, active: true, limits: { app_slug: 'invicta', credits_monthly: 60, replay_retention_days: 30 } },
  { slug: 'invicta-pro', name: 'Invicta Pro', monthly_price: 60, active: true, limits: { app_slug: 'invicta', credits_monthly: 250, replay_retention_days: 365 } },
  { slug: 'invicta-business', name: 'Invicta Business', monthly_price: 120, active: true, limits: { app_slug: 'invicta', credits_monthly: 700, replay_retention_days: null } },
];

function seedFor(plan: string, consumed: number, status = 'active') {
  return {
    subscription_plans: PLAN_ROWS,
    user_app_subscriptions: [
      {
        id: 'sub-1',
        user_id: USER,
        app_slug: 'invicta',
        plan,
        status,
        current_period_start: PERIOD_START,
        current_period_end: PERIOD_END,
      },
    ],
    user_app_credit_wallets: [
      { user_id: USER, app_slug: 'invicta', balance: 500, lifetime_granted: 1000, lifetime_used: consumed },
    ],
    user_app_credit_ledger: [
      {
        user_id: USER,
        app_slug: 'invicta',
        operation: 'studio_job',
        credits_delta: -consumed,
        balance_after: 500,
        source: 'usage',
        created_at: IN_PERIOD,
        metadata: {},
      },
      // A prior-period debit must NOT count toward this period's meter.
      {
        user_id: USER,
        app_slug: 'invicta',
        operation: 'studio_job',
        credits_delta: -999,
        balance_after: 500,
        source: 'usage',
        created_at: '2026-11-15T00:00:00.000Z',
        metadata: {},
      },
    ],
  };
}

describe('addendum grade map — defined against the catalog plans', () => {
  it('maps Basic/Premium/Enterprise Grade to the plan slugs with catalog ceilings', () => {
    expect(INVICTA_GRADES['invicta-personal']).toMatchObject({
      grade: 'Basic',
      creditCeiling: 60,
      replayRetentionDays: 30,
      nextPlanSlug: 'invicta-pro',
    });
    expect(INVICTA_GRADES['invicta-pro']).toMatchObject({
      grade: 'Premium',
      creditCeiling: 250,
      replayRetentionDays: 365,
      nextPlanSlug: 'invicta-business',
    });
    expect(INVICTA_GRADES['invicta-business']).toMatchObject({
      grade: 'Enterprise Grade',
      creditCeiling: 700,
      replayRetentionDays: null,
      nextPlanSlug: null,
    });
  });
});

describe('grade ceiling evaluation — automatic upgrade', () => {
  it('crossing 60 on Personal upgrades to Pro exactly once, grants the new allowance, and records the addendum-citing event', async () => {
    const db = makeFakeDb(seedFor('invicta-personal', 61));

    const first = await evaluateInvictaGradeUpgrade(db, USER);
    expect(first.upgraded).toBe(true);
    expect(first.fromPlan).toBe('invicta-personal');
    expect(first.toPlan).toBe('invicta-pro');
    expect(first.consumption).toBe(61);
    expect(first.ceiling).toBe(60);

    const sub = db.store.get('user_app_subscriptions')[0];
    expect(sub.plan).toBe('invicta-pro');

    // Full new-tier allowance (250) granted through the fulfillment path.
    const grants = db.rpcCalls.filter((c: Row) => c.fn === 'grant_app_credits');
    expect(grants).toHaveLength(1);
    expect(grants[0].args.p_credits).toBe(250);
    expect(db.store.get('user_app_credit_wallets')[0].balance).toBe(750);

    const events = db.store
      .get('user_app_credit_ledger')
      .filter((row: Row) => row.operation === INVICTA_GRADE_UPGRADE_OPERATION);
    expect(events).toHaveLength(1);
    expect(events[0].metadata.addendum_version).toBe(INVICTA_ADDENDUM_VERSION);
    expect(events[0].metadata.from_plan).toBe('invicta-personal');
    expect(events[0].metadata.to_plan).toBe('invicta-pro');
    expect(events[0].metadata.consumption).toBe(61);
    expect(events[0].metadata.ceiling).toBe(60);

    // Repeat evaluation no-ops: no second swap, grant, or event.
    const second = await evaluateInvictaGradeUpgrade(db, USER);
    expect(second.upgraded).toBe(false);
    expect(db.rpcCalls.filter((c: Row) => c.fn === 'grant_app_credits')).toHaveLength(1);
    expect(
      db.store
        .get('user_app_credit_ledger')
        .filter((row: Row) => row.operation === INVICTA_GRADE_UPGRADE_OPERATION),
    ).toHaveLength(1);
    expect(db.store.get('user_app_subscriptions')[0].plan).toBe('invicta-pro');
  });

  it('crossing 250 on Pro upgrades to Business', async () => {
    const db = makeFakeDb(seedFor('invicta-pro', 251));
    const result = await evaluateInvictaGradeUpgrade(db, USER);
    expect(result.upgraded).toBe(true);
    expect(result.toPlan).toBe('invicta-business');
    expect(db.store.get('user_app_subscriptions')[0].plan).toBe('invicta-business');
    const grants = db.rpcCalls.filter((c: Row) => c.fn === 'grant_app_credits');
    expect(grants).toHaveLength(1);
    expect(grants[0].args.p_credits).toBe(700);
  });

  it('Business at 700+ does nothing — top grade, no error', async () => {
    const db = makeFakeDb(seedFor('invicta-business', 701));
    const result = await evaluateInvictaGradeUpgrade(db, USER);
    expect(result.upgraded).toBe(false);
    expect(result.reason).toBe('top_grade');
    expect(db.store.get('user_app_subscriptions')[0].plan).toBe('invicta-business');
    expect(db.rpcCalls).toHaveLength(0);
  });

  it('a trial subscription never upgrades', async () => {
    const db = makeFakeDb(seedFor('invicta-personal', 61, 'trial'));
    const result = await evaluateInvictaGradeUpgrade(db, USER);
    expect(result.upgraded).toBe(false);
    expect(result.reason).toBe('not_paid_subscription');
    expect(db.store.get('user_app_subscriptions')[0].plan).toBe('invicta-personal');
    expect(db.rpcCalls).toHaveLength(0);
  });

  it('at or below the ceiling nothing happens', async () => {
    const db = makeFakeDb(seedFor('invicta-personal', 60));
    const result = await evaluateInvictaGradeUpgrade(db, USER);
    expect(result.upgraded).toBe(false);
    expect(result.reason).toBe('below_ceiling');
    expect(result.consumption).toBe(60);
    expect(db.store.get('user_app_subscriptions')[0].plan).toBe('invicta-personal');
    expect(db.rpcCalls).toHaveLength(0);
    expect(
      db.store
        .get('user_app_credit_ledger')
        .filter((row: Row) => row.operation === INVICTA_GRADE_UPGRADE_OPERATION),
    ).toHaveLength(0);
  });
});
