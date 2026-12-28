// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

// The shared subscription sync prefers an admin client when one exists;
// in unit tests there is none, so it must fall back to the fake client
// each test passes in — exactly the production cold-start fallback.
vi.mock('@/lib/supabase/admin', () => ({
  getAdminClient: async () => null,
  requireAdminClient: async () => {
    throw new Error('requireAdminClient is not available in unit tests');
  },
}));

import { getInvictaAccess } from '@/lib/invicta/access';
import { authorizeInvictaStudioJob } from '@/lib/invicta/job-gate';
import { grantInvictaCredits, getInvictaCreditBalance } from '@/lib/invicta/credits';
import { INVICTA_CREDIT_COSTS, INVICTA_TRIAL } from '@/lib/invicta/credit-policy';

/**
 * Invicta LOCKDOWN — end-to-end proof (Elizabeth Greene, Dec 24, 2026).
 *
 * The free allowance and the trial must ACTUALLY lock down when
 * exhausted: a customer with no active paid period and no credits
 * cannot run jobs; keeping going requires purchasing credits.
 *
 * This suite drives the REAL gate code — getInvictaAccess,
 * authorizeInvictaStudioJob, grantInvictaCredits — against a stateful
 * in-memory Supabase fake in the same style as
 * tests/unit/invicta-commerce.test.ts: the fake wallet's balance
 * actually changes when the consume_app_credits / grant_app_credits
 * RPCs are called, and subscription rows carry the status /
 * trial_ends_at each scenario controls. No gate logic is
 * reimplemented here.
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
  contains(column: string, value: Record<string, unknown>) {
    this.filters.push((row) =>
      Object.entries(value).every(([key, v]) => row[column]?.[key] === v),
    );
    return this;
  }
  in(column: string, values: unknown[]) {
    this.filters.push((row) => values.includes(row[column]));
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
      if (fn === 'consume_app_credits') {
        if (!wallet || wallet.balance < args.p_cost) {
          return { data: [{ success: false, balance: wallet?.balance ?? 0 }], error: null };
        }
        wallet.balance -= args.p_cost;
        wallet.lifetime_used = (wallet.lifetime_used ?? 0) + args.p_cost;
        ledger.push({
          user_id: args.p_user_id,
          app_slug: args.p_app_slug,
          operation: args.p_operation,
          credits_delta: -args.p_cost,
          balance_after: wallet.balance,
          source: 'usage',
          metadata: {},
        });
        return { data: [{ success: true, balance: wallet.balance }], error: null };
      }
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
const future = (days = 7) => new Date(Date.now() + days * 86_400_000).toISOString();
const past = () => new Date(Date.now() - 86_400_000).toISOString();

const customerProfile = { profiles: [{ id: USER, role: 'customer' }] };

function trialSub(trialEndsAt: string): Row {
  return {
    id: 'sub-1',
    user_id: USER,
    app_slug: 'invicta',
    plan: 'starter',
    status: 'trial',
    trial_ends_at: trialEndsAt,
    current_period_start: past(),
    current_period_end: trialEndsAt,
    stripe_subscription_id: null,
  };
}

function activeSub(plan = 'invicta-personal'): Row {
  return {
    id: 'sub-1',
    user_id: USER,
    app_slug: 'invicta',
    plan,
    status: 'active',
    trial_ends_at: null,
    current_period_start: past(),
    current_period_end: future(30),
    stripe_subscription_id: null,
  };
}

function wallet(balance: number, granted = balance): Row {
  return {
    user_id: USER,
    app_slug: 'invicta',
    balance,
    lifetime_granted: granted,
    lifetime_used: granted - balance,
  };
}

const consumeCalls = (db: any) => db.rpcCalls.filter((c: Row) => c.fn === 'consume_app_credits');
const walletBalance = (db: any) => db.store.get('user_app_credit_wallets')[0].balance;

describe('policy constants — the lockdown numbers under test', () => {
  it('trial is 14 days / 25 credits and a studio job costs exactly 2 credits', () => {
    expect(INVICTA_TRIAL.days).toBe(14);
    expect(INVICTA_TRIAL.credits).toBe(25);
    expect(INVICTA_CREDIT_COSTS.studio_job).toBe(2);
  });
});

describe('1. NO SUBSCRIPTION — locked out at both gates, nothing charged', () => {
  it('getInvictaAccess denies with subscription_required', async () => {
    const db = makeFakeDb({ ...customerProfile });
    const access = await getInvictaAccess(USER, db);
    expect(access.allowed).toBe(false);
    expect(access.reason).toBe('subscription_required');
    expect(access.isAdmin).toBe(false);
  });

  it('authorizeInvictaStudioJob denies with charged=0 and never touches the wallet RPC', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_credit_wallets: [wallet(25)],
    });
    const gate = await authorizeInvictaStudioJob(db, USER);
    expect(gate.allowed).toBe(false);
    expect(gate.charged).toBe(0);
    if (!gate.allowed) expect(gate.reason).toBe('subscription_required');
    expect(db.rpcCalls).toHaveLength(0);
    // Even a funded wallet does not help without entitlement.
    expect(walletBalance(db)).toBe(25);
  });
});

describe('2. TRIAL ACTIVE, 25 CREDITS — every job debits exactly 2', () => {
  it('runs jobs and decrements the balance 25 → 23 → 21 → … → 1', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [trialSub(future(INVICTA_TRIAL.days))],
      user_app_credit_wallets: [wallet(INVICTA_TRIAL.credits)],
    });

    const access = await getInvictaAccess(USER, db);
    expect(access).toMatchObject({ allowed: true, status: 'trial' });

    const expectedBalances: number[] = [];
    for (let b = 23; b >= 1; b -= 2) expectedBalances.push(b);

    const seen: number[] = [];
    for (let i = 0; i < expectedBalances.length; i++) {
      const gate = await authorizeInvictaStudioJob(db, USER);
      expect(gate.allowed).toBe(true);
      if (gate.allowed) {
        expect(gate.charged).toBe(2);
        expect(gate.isTrial).toBe(true);
        seen.push(gate.balance as number);
      }
    }
    expect(seen).toEqual(expectedBalances);
    expect(walletBalance(db)).toBe(1);
    expect(await getInvictaCreditBalance(db, USER)).toBe(1);

    // Every debit went through the metering RPC and left a ledger row.
    expect(consumeCalls(db)).toHaveLength(expectedBalances.length);
    for (const call of consumeCalls(db)) {
      expect(call.args).toMatchObject({
        p_user_id: USER,
        p_app_slug: 'invicta',
        p_operation: 'studio_job',
        p_cost: 2,
      });
    }
    const ledger = db.store.get('user_app_credit_ledger');
    expect(ledger).toHaveLength(expectedBalances.length);
    expect(ledger.map((row: Row) => row.balance_after)).toEqual(expectedBalances);
    expect(ledger.every((row: Row) => row.credits_delta === -2)).toBe(true);
  });
});

describe('3. TRIAL CREDITS EXHAUSTED — job gate locks, access itself still open', () => {
  it.each([1, 0])(
    'at balance %i the next job is denied insufficient_credits, charged=0, balance unchanged',
    async (balance) => {
      const db = makeFakeDb({
        ...customerProfile,
        user_app_subscriptions: [trialSub(future())],
        user_app_credit_wallets: [wallet(balance, INVICTA_TRIAL.credits)],
      });

      const gate = await authorizeInvictaStudioJob(db, USER);
      expect(gate.allowed).toBe(false);
      expect(gate.charged).toBe(0);
      if (!gate.allowed) {
        expect(gate.reason).toBe('insufficient_credits');
        expect(gate.error).toContain('trial credits are used up');
      }
      expect(gate.balance).toBe(balance);
      expect(walletBalance(db)).toBe(balance);
      // The failed attempt wrote no usage ledger row.
      expect(db.store.get('user_app_credit_ledger') ?? []).toHaveLength(0);
    },
  );

  it('access is still allowed while the trial is unexpired — the lockdown is at the job gate', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [trialSub(future())],
      user_app_credit_wallets: [wallet(0, INVICTA_TRIAL.credits)],
    });
    const access = await getInvictaAccess(USER, db);
    expect(access).toMatchObject({ allowed: true, status: 'trial' });
    const gate = await authorizeInvictaStudioJob(db, USER);
    expect(gate.allowed).toBe(false);
    if (!gate.allowed) expect(gate.reason).toBe('insufficient_credits');
  });
});

describe('4. TRIAL EXPIRED — expiry beats balance at both gates', () => {
  it('getInvictaAccess denies with trial_expired and the sync durably transitions the row', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [trialSub(past())],
      user_app_credit_wallets: [wallet(25)],
    });
    const access = await getInvictaAccess(USER, db);
    expect(access.allowed).toBe(false);
    expect(access.reason).toBe('trial_expired');
    expect(access.status).toBe('expired');
    // lib/apps/sync-subscription.ts transitions the record itself:
    // status flips to 'inactive' so the shutoff is durable, and the
    // access layer surfaces that transition as reason 'trial_expired'.
    expect(db.store.get('user_app_subscriptions')[0].status).toBe('inactive');
  });

  it('the job gate denies with the trial-expired error even though credits remain — no debit attempted', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [trialSub(past())],
      user_app_credit_wallets: [wallet(25)],
    });
    const gate = await authorizeInvictaStudioJob(db, USER);
    expect(gate.allowed).toBe(false);
    expect(gate.charged).toBe(0);
    if (!gate.allowed) {
      expect(gate.reason).toBe('trial_expired');
      expect(gate.error).toBe(
        'Your 14-day Invicta free trial has expired. Subscribe to keep building.',
      );
    }
    expect(consumeCalls(db)).toHaveLength(0);
    expect(walletBalance(db)).toBe(25);
  });
});

describe('5. PURCHASE UNBLOCKS — buying credits through the real grant path reopens the gate', () => {
  it('an exhausted trial user who buys a credit pack can run jobs again, charged exactly 2', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [trialSub(future())],
      user_app_credit_wallets: [wallet(1, INVICTA_TRIAL.credits)],
    });

    const blocked = await authorizeInvictaStudioJob(db, USER);
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) expect(blocked.reason).toBe('insufficient_credits');

    // The credit-pack path: fulfillment grants through grantInvictaCredits
    // with source 'purchase' — the ledger write is part of the proof.
    const granted = await grantInvictaCredits(db, {
      userId: USER,
      credits: 100,
      operation: 'credit_pack_purchase',
      source: 'purchase',
      idempotencyKey: 'order-lockdown-1',
    });
    expect(granted.balance).toBe(101);
    const ledger = db.store.get('user_app_credit_ledger');
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({
      operation: 'credit_pack_purchase',
      credits_delta: 100,
      balance_after: 101,
      source: 'purchase',
    });

    const gate = await authorizeInvictaStudioJob(db, USER);
    expect(gate).toMatchObject({ allowed: true, charged: 2, balance: 99, isTrial: true });
    expect(walletBalance(db)).toBe(99);
  });

  it('an expired trial turned paid (active subscription + purchased credits) runs jobs again', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [trialSub(past())],
      user_app_credit_wallets: [wallet(3, INVICTA_TRIAL.credits)],
    });

    const blocked = await authorizeInvictaStudioJob(db, USER);
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) expect(blocked.reason).toBe('trial_expired');

    // Paid conversion state: the subscription row is now active for a
    // fresh paid period (what fulfillment writes), and the purchase
    // grant lands through the real grant path.
    const sub = db.store.get('user_app_subscriptions')[0];
    Object.assign(sub, {
      plan: 'invicta-personal',
      status: 'active',
      trial_ends_at: null,
      current_period_start: new Date().toISOString(),
      current_period_end: future(30),
    });
    const granted = await grantInvictaCredits(db, {
      userId: USER,
      credits: 60,
      operation: 'credit_pack_purchase',
      source: 'purchase',
      idempotencyKey: 'order-lockdown-2',
    });
    expect(granted.balance).toBe(63);

    const access = await getInvictaAccess(USER, db);
    expect(access).toMatchObject({ allowed: true, status: 'active', plan: 'invicta-personal' });

    const gate = await authorizeInvictaStudioJob(db, USER);
    expect(gate).toMatchObject({ allowed: true, charged: 2, balance: 61, isTrial: false });
    expect(walletBalance(db)).toBe(61);
  });
});

describe('6. PAID PLAN METERING — paid customers are metered by the same rule', () => {
  it('Personal allowance (60 credits) decrements 2 per job until insufficient, then blocks', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [activeSub('invicta-personal')],
      user_app_credit_wallets: [wallet(60)],
    });

    const access = await getInvictaAccess(USER, db);
    expect(access).toMatchObject({ allowed: true, status: 'active', plan: 'invicta-personal' });

    // 60 credits / 2 per job = exactly 30 jobs, balances 58, 56, …, 0.
    const expectedBalances: number[] = [];
    for (let b = 58; b >= 0; b -= 2) expectedBalances.push(b);

    const seen: number[] = [];
    for (let i = 0; i < expectedBalances.length; i++) {
      const gate = await authorizeInvictaStudioJob(db, USER);
      expect(gate.allowed).toBe(true);
      if (gate.allowed) {
        expect(gate.charged).toBe(2);
        expect(gate.isTrial).toBe(false);
        seen.push(gate.balance as number);
      }
    }
    expect(seen).toEqual(expectedBalances);
    expect(walletBalance(db)).toBe(0);

    // Job 31: the paid customer is locked down by the same rule.
    const blocked = await authorizeInvictaStudioJob(db, USER);
    expect(blocked.allowed).toBe(false);
    expect(blocked.charged).toBe(0);
    if (!blocked.allowed) {
      expect(blocked.reason).toBe('insufficient_credits');
      expect(blocked.error).toContain('Buy a credit pack to keep building');
    }
    expect(walletBalance(db)).toBe(0);
    expect(db.store.get('user_app_credit_ledger')).toHaveLength(30);
  });
});

describe('7. ADMIN BYPASS — the one explicit exception to metering', () => {
  it('a platform admin runs jobs with no subscription, no wallet, and no metering', async () => {
    const db = makeFakeDb({ profiles: [{ id: USER, role: 'admin' }] });

    const access = await getInvictaAccess(USER, db);
    expect(access).toMatchObject({ allowed: true, isAdmin: true, status: 'active' });

    const gate = await authorizeInvictaStudioJob(db, USER);
    expect(gate).toMatchObject({ allowed: true, charged: 0, balance: null, isTrial: false });
    // Metering is skipped entirely — no RPC is even attempted.
    expect(db.rpcCalls).toHaveLength(0);
  });
});

describe('8. BROWSER JOB POLICY — browser jobs cost exactly 5 credits', () => {
  it('browser_job is 5 credits in the credit policy', () => {
    expect(INVICTA_CREDIT_COSTS.browser_job).toBe(5);
  });
});

describe('9. BROWSER JOB — TRIAL ACTIVE, 25 CREDITS — every job debits exactly 5', () => {
  it('runs browser jobs and decrements the balance 25 → 20 → 15 → 10 → 5 → 0, then the 6th is denied', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [trialSub(future(INVICTA_TRIAL.days))],
      user_app_credit_wallets: [wallet(INVICTA_TRIAL.credits)],
    });

    const expectedBalances = [20, 15, 10, 5, 0];

    const seen: number[] = [];
    for (let i = 0; i < expectedBalances.length; i++) {
      const gate = await authorizeInvictaStudioJob(db, USER, 'browser_job');
      expect(gate.allowed).toBe(true);
      if (gate.allowed) {
        expect(gate.charged).toBe(5);
        expect(gate.isTrial).toBe(true);
        seen.push(gate.balance as number);
      }
    }
    expect(seen).toEqual(expectedBalances);
    expect(walletBalance(db)).toBe(0);
    expect(await getInvictaCreditBalance(db, USER)).toBe(0);

    // Every debit went through the metering RPC with the browser_job operation.
    expect(consumeCalls(db)).toHaveLength(expectedBalances.length);
    for (const call of consumeCalls(db)) {
      expect(call.args).toMatchObject({
        p_user_id: USER,
        p_app_slug: 'invicta',
        p_operation: 'browser_job',
        p_cost: 5,
      });
    }
    const ledger = db.store.get('user_app_credit_ledger');
    expect(ledger).toHaveLength(expectedBalances.length);
    expect(ledger.map((row: Row) => row.balance_after)).toEqual(expectedBalances);
    expect(ledger.every((row: Row) => row.credits_delta === -5)).toBe(true);
    expect(ledger.every((row: Row) => row.operation === 'browser_job')).toBe(true);

    // The 6th browser job is denied — insufficient credits, nothing charged.
    const blocked = await authorizeInvictaStudioJob(db, USER, 'browser_job');
    expect(blocked.allowed).toBe(false);
    expect(blocked.charged).toBe(0);
    if (!blocked.allowed) {
      expect(blocked.reason).toBe('insufficient_credits');
    }
    expect(blocked.balance).toBe(0);
    expect(walletBalance(db)).toBe(0);
    // The failed attempt wrote no additional usage ledger row.
    expect(db.store.get('user_app_credit_ledger')).toHaveLength(expectedBalances.length);
  });
});

describe('10. BROWSER JOB — MIXED METERING — studio and browser jobs share one wallet', () => {
  it('studio (2) then browser (5) draw from the same wallet: 25 → 23 → 18', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [trialSub(future(INVICTA_TRIAL.days))],
      user_app_credit_wallets: [wallet(INVICTA_TRIAL.credits)],
    });

    const studioGate = await authorizeInvictaStudioJob(db, USER, 'studio_job');
    expect(studioGate).toMatchObject({ allowed: true, charged: 2, balance: 23 });
    expect(walletBalance(db)).toBe(23);

    const browserGate = await authorizeInvictaStudioJob(db, USER, 'browser_job');
    expect(browserGate).toMatchObject({ allowed: true, charged: 5, balance: 18 });
    expect(walletBalance(db)).toBe(18);
    expect(await getInvictaCreditBalance(db, USER)).toBe(18);

    expect(consumeCalls(db)).toHaveLength(2);
    expect(consumeCalls(db)[0].args).toMatchObject({ p_operation: 'studio_job', p_cost: 2 });
    expect(consumeCalls(db)[1].args).toMatchObject({ p_operation: 'browser_job', p_cost: 5 });

    const ledger = db.store.get('user_app_credit_ledger');
    expect(ledger).toHaveLength(2);
    expect(ledger[0]).toMatchObject({ operation: 'studio_job', credits_delta: -2, balance_after: 23 });
    expect(ledger[1]).toMatchObject({ operation: 'browser_job', credits_delta: -5, balance_after: 18 });
  });
});

describe('11. BROWSER JOB — TRIAL EXPIRED — expiry beats balance', () => {
  it('the job gate denies a browser job with trial_expired even though credits remain — no debit attempted', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [trialSub(past())],
      user_app_credit_wallets: [wallet(25)],
    });

    const gate = await authorizeInvictaStudioJob(db, USER, 'browser_job');
    expect(gate.allowed).toBe(false);
    expect(gate.charged).toBe(0);
    if (!gate.allowed) {
      expect(gate.reason).toBe('trial_expired');
      expect(gate.error).toBe(
        'Your 14-day Invicta free trial has expired. Subscribe to keep building.',
      );
    }
    expect(consumeCalls(db)).toHaveLength(0);
    expect(walletBalance(db)).toBe(25);
  });
});

describe('12. BROWSER JOB — NO SUBSCRIPTION — locked out, nothing charged', () => {
  it('authorizeInvictaStudioJob denies a browser job with subscription_required and never touches the wallet RPC', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_credit_wallets: [wallet(25)],
    });

    const gate = await authorizeInvictaStudioJob(db, USER, 'browser_job');
    expect(gate.allowed).toBe(false);
    expect(gate.charged).toBe(0);
    if (!gate.allowed) expect(gate.reason).toBe('subscription_required');
    expect(db.rpcCalls).toHaveLength(0);
    // Even a funded wallet does not help without entitlement.
    expect(walletBalance(db)).toBe(25);
  });
});

describe('13. BROWSER JOB — PURCHASE UNBLOCKS — buying credits reopens the browser gate', () => {
  it('an exhausted trial user who buys credits can run browser jobs again, charged exactly 5', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [trialSub(future())],
      user_app_credit_wallets: [wallet(0, INVICTA_TRIAL.credits)],
    });

    const blocked = await authorizeInvictaStudioJob(db, USER, 'browser_job');
    expect(blocked.allowed).toBe(false);
    expect(blocked.charged).toBe(0);
    if (!blocked.allowed) expect(blocked.reason).toBe('insufficient_credits');
    expect(walletBalance(db)).toBe(0);

    // The credit-pack path: fulfillment grants through grantInvictaCredits
    // with source 'purchase' — the ledger write is part of the proof.
    const granted = await grantInvictaCredits(db, {
      userId: USER,
      credits: 100,
      operation: 'credit_pack_purchase',
      source: 'purchase',
      idempotencyKey: 'order-lockdown-browser-1',
    });
    expect(granted.balance).toBe(100);
    const ledger = db.store.get('user_app_credit_ledger');
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({
      operation: 'credit_pack_purchase',
      credits_delta: 100,
      balance_after: 100,
      source: 'purchase',
    });

    const gate = await authorizeInvictaStudioJob(db, USER, 'browser_job');
    expect(gate).toMatchObject({ allowed: true, charged: 5, balance: 95, isTrial: true });
    expect(walletBalance(db)).toBe(95);
  });
});

describe('14. TRIAL WALL — ADD CREDITS is a real way forward (owner ruling, Dec 28, 2026)', () => {
  it('an expired trial that buys a credit pack reopens as pay-as-you-go credits access, metered, and shuts down again at zero', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [trialSub(past())],
      user_app_credit_wallets: [wallet(0, 25)],
    });

    // Before any purchase the expired trial is shut down.
    const shut = await getInvictaAccess(USER, db);
    expect(shut.allowed).toBe(false);
    expect(shut.reason).toBe('trial_expired');

    // The purchase itself: fulfillment grants through the real grant
    // path with the credit_pack_purchase operation.
    const granted = await grantInvictaCredits(db, {
      userId: USER,
      credits: 25,
      operation: 'credit_pack_purchase',
      source: 'purchase',
      idempotencyKey: 'order-wall-1',
    });
    expect(granted.balance).toBe(25);

    // The wall's add-credits option now restores access — as
    // pay-as-you-go 'credits', not as a revived trial.
    const reopened = await getInvictaAccess(USER, db);
    expect(reopened.allowed).toBe(true);
    expect(reopened.status).toBe('credits');

    // Work runs and meters from the same wallet at the studio rate.
    const gate = await authorizeInvictaStudioJob(db, USER);
    expect(gate).toMatchObject({ allowed: true, charged: 2, balance: 23, isTrial: false });
    expect(walletBalance(db)).toBe(23);

    // When the purchased balance reaches zero the shutdown is
    // automatic again — no nag, no grace period.
    db.store.get('user_app_credit_wallets')[0].balance = 0;
    const shutAgain = await getInvictaAccess(USER, db);
    expect(shutAgain.allowed).toBe(false);
    expect(shutAgain.reason).toBe('trial_expired');
    const gateShut = await authorizeInvictaStudioJob(db, USER);
    expect(gateShut.allowed).toBe(false);
    expect(consumeCalls(db)).toHaveLength(1);
  });

  it('a pack purchase whose credits are fully spent does NOT reopen an expired trial', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [trialSub(past())],
      user_app_credit_wallets: [wallet(0, 25)],
      user_app_credit_ledger: [
        {
          user_id: USER,
          app_slug: 'invicta',
          operation: 'credit_pack_purchase',
          credits_delta: 25,
          balance_after: 0,
          source: 'purchase',
          metadata: {},
        },
      ],
    });
    const access = await getInvictaAccess(USER, db);
    expect(access.allowed).toBe(false);
    expect(access.reason).toBe('trial_expired');
  });

  it('a balance that never came from a credit-pack purchase does NOT reopen an expired trial', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [trialSub(past())],
      user_app_credit_wallets: [wallet(25)],
      user_app_credit_ledger: [
        {
          user_id: USER,
          app_slug: 'invicta',
          operation: 'subscription_credit_grant',
          credits_delta: 25,
          balance_after: 25,
          source: 'subscription',
          metadata: {},
        },
      ],
    });
    const access = await getInvictaAccess(USER, db);
    expect(access.allowed).toBe(false);
    expect(access.reason).toBe('trial_expired');
  });
});
