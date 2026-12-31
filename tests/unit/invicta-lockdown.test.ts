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
import {
  debitInvictaCredits,
  debitInvictaWorkCredits,
  getInvictaCreditBalance,
  getInvictaWorkCreditBalance,
  grantInvictaCredits,
  grantInvictaWorkCredits,
  INVICTA_WORK_CREDIT_APP_SLUG,
} from '@/lib/invicta/credits';
import {
  getInvictaTakeAway,
  INVICTA_TAKEAWAY_PLANS,
  shouldPromptTakeAwayUpgrade,
} from '@/lib/invicta/take-away';
import { INVICTA_FAILURE_FAULT, invictaFailureFault } from '@/lib/invicta/failure-fault';
import {
  INVICTA_CUSTOMER_EXECUTION_KINDS,
  INVICTA_CUSTOMER_RUN_FILTER,
} from '@/lib/invicta/customer-run-scope';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { INVICTA_CREDIT_COSTS, INVICTA_TRIAL, INVICTA_WORK_CREDITS_BUY_CTA } from '@/lib/invicta/credit-policy';
import {
  INVICTA_REPLENISH_PLANS,
  invictaRefillDifference,
  invictaReplenishCycle,
  runInvictaWeeklyReplenish,
  shouldPromptBuyWorkCredits,
} from '@/lib/invicta/replenish';
import {
  getInvictaAutopayDeal,
  INVICTA_WORK_PACK_PURCHASE_OPERATION,
  INVICTA_WORK_PACKS,
  isWorkCreditPackProduct,
  sumWorkPackAutopayDiscountCents,
  workPackAutopayUnitPriceCents,
} from '@/lib/invicta/work-packs';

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
          id: `ledger-${ledger.length + 1}`,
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
          id: `ledger-${ledger.length + 1}`,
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

function workWallet(balance: number, granted = balance): Row {
  return {
    user_id: USER,
    app_slug: INVICTA_WORK_CREDIT_APP_SLUG,
    balance,
    lifetime_granted: granted,
    lifetime_used: granted - balance,
  };
}

const purseBalance = (db: any, slug: string) =>
  db.store.get('user_app_credit_wallets').find((w: Row) => w.app_slug === slug)?.balance;

const consumeCalls = (db: any) => db.rpcCalls.filter((c: Row) => c.fn === 'consume_app_credits');
const walletBalance = (db: any) => db.store.get('user_app_credit_wallets')[0].balance;

describe('policy constants — the lockdown numbers under test', () => {
  it('trial is 14 days, split 20 regular + 5 work credits (owner ruling, Dec 28, 2026), and a studio job costs exactly 2 credits', () => {
    expect(INVICTA_TRIAL.days).toBe(14);
    expect(INVICTA_TRIAL.credits).toBe(20);
    expect(INVICTA_TRIAL.workCredits).toBe(5);
    expect(INVICTA_CREDIT_COSTS.studio_job).toBe(2);
    // The two purses are two wallets: the work purse lives under its
    // own slug and can never be the regular wallet.
    expect(INVICTA_WORK_CREDIT_APP_SLUG).toBe('invicta-work');
    expect(INVICTA_TAKEAWAY_PLANS).toEqual(['invicta-pro', 'invicta-business']);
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

describe('2. TRIAL ACTIVE, 20 REGULAR CREDITS — every job debits exactly 2', () => {
  it('runs jobs and decrements the balance 20 → 18 → 16 → … → 0', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [trialSub(future(INVICTA_TRIAL.days))],
      user_app_credit_wallets: [wallet(INVICTA_TRIAL.credits)],
    });

    const access = await getInvictaAccess(USER, db);
    expect(access).toMatchObject({ allowed: true, status: 'trial' });

    const expectedBalances: number[] = [];
    for (let b = INVICTA_TRIAL.credits - 2; b >= 0; b -= 2) expectedBalances.push(b);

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
    expect(walletBalance(db)).toBe(0);
    expect(await getInvictaCreditBalance(db, USER)).toBe(0);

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
        'Your Invicta free trial has ended. Subscribe to keep building, or add credits and keep working pay-as-you-go until your balance reaches zero.',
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

describe('9. BROWSER JOB — TRIAL ACTIVE — the Browser debits the WORK purse only, 5 → 0', () => {
  it('one Browser job spends the whole 5-credit work purse; the regular purse is never touched; the next job is denied', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [trialSub(future(INVICTA_TRIAL.days))],
      user_app_credit_wallets: [wallet(INVICTA_TRIAL.credits), workWallet(INVICTA_TRIAL.workCredits)],
    });

    const gate = await authorizeInvictaStudioJob(db, USER, 'browser_job');
    expect(gate).toMatchObject({ allowed: true, charged: 5, balance: 0, isTrial: true });
    expect(await getInvictaWorkCreditBalance(db, USER)).toBe(0);
    // The regular purse still holds the full trial grant — no pooling.
    expect(await getInvictaCreditBalance(db, USER)).toBe(INVICTA_TRIAL.credits);
    expect(purseBalance(db, 'invicta')).toBe(INVICTA_TRIAL.credits);

    // The debit went through the metering RPC against the WORK purse.
    expect(consumeCalls(db)).toHaveLength(1);
    expect(consumeCalls(db)[0].args).toMatchObject({
      p_user_id: USER,
      p_app_slug: 'invicta-work',
      p_operation: 'browser_job',
      p_cost: 5,
    });
    const ledger = db.store.get('user_app_credit_ledger');
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({
      app_slug: 'invicta-work',
      operation: 'browser_job',
      credits_delta: -5,
      balance_after: 0,
    });

    // The work purse is empty: the Browser stops here, charged nothing.
    const blocked = await authorizeInvictaStudioJob(db, USER, 'browser_job');
    expect(blocked.allowed).toBe(false);
    expect(blocked.charged).toBe(0);
    if (!blocked.allowed) {
      expect(blocked.reason).toBe('insufficient_credits');
      expect(blocked.error).toContain('work credits');
    }
    expect(blocked.balance).toBe(0);
    expect(await getInvictaCreditBalance(db, USER)).toBe(INVICTA_TRIAL.credits);
    expect(db.store.get('user_app_credit_ledger')).toHaveLength(1);

    // …and the regular chatbot/Studio side is NOT stopped by the empty
    // work purse (owner clarification, Dec 28, 2026): a studio job
    // still runs against the regular purse.
    const studio = await authorizeInvictaStudioJob(db, USER, 'studio_job');
    expect(studio).toMatchObject({ allowed: true, charged: 2, balance: INVICTA_TRIAL.credits - 2 });
  });
});

describe('10. TWO PURSES — studio and Browser jobs never pool (owner ruling, Dec 28, 2026)', () => {
  it('studio (2, regular) then Browser (5, work): each purse moves alone', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [trialSub(future(INVICTA_TRIAL.days))],
      user_app_credit_wallets: [wallet(INVICTA_TRIAL.credits), workWallet(INVICTA_TRIAL.workCredits)],
    });

    const studioGate = await authorizeInvictaStudioJob(db, USER, 'studio_job');
    expect(studioGate).toMatchObject({ allowed: true, charged: 2, balance: 18 });
    expect(purseBalance(db, 'invicta')).toBe(18);
    expect(purseBalance(db, 'invicta-work')).toBe(5);

    const browserGate = await authorizeInvictaStudioJob(db, USER, 'browser_job');
    expect(browserGate).toMatchObject({ allowed: true, charged: 5, balance: 0 });
    expect(purseBalance(db, 'invicta-work')).toBe(0);
    expect(purseBalance(db, 'invicta')).toBe(18);
    expect(await getInvictaCreditBalance(db, USER)).toBe(18);
    expect(await getInvictaWorkCreditBalance(db, USER)).toBe(0);

    expect(consumeCalls(db)).toHaveLength(2);
    expect(consumeCalls(db)[0].args).toMatchObject({ p_app_slug: 'invicta', p_operation: 'studio_job', p_cost: 2 });
    expect(consumeCalls(db)[1].args).toMatchObject({ p_app_slug: 'invicta-work', p_operation: 'browser_job', p_cost: 5 });

    const ledger = db.store.get('user_app_credit_ledger');
    expect(ledger).toHaveLength(2);
    expect(ledger[0]).toMatchObject({ app_slug: 'invicta', operation: 'studio_job', credits_delta: -2, balance_after: 18 });
    expect(ledger[1]).toMatchObject({ app_slug: 'invicta-work', operation: 'browser_job', credits_delta: -5, balance_after: 0 });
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
        'Your Invicta free trial has ended. Subscribe to keep building, or add credits and keep working pay-as-you-go until your balance reaches zero.',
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

describe('13. BROWSER JOB — A REGULAR PACK DOES NOT UNBLOCK IT; WORK CREDITS DO (no pooling)', () => {
  it('buying regular credits leaves an empty work purse empty; granting work credits reopens the Browser at exactly 5', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [trialSub(future())],
      user_app_credit_wallets: [wallet(0, INVICTA_TRIAL.credits), workWallet(0, INVICTA_TRIAL.workCredits)],
    });

    const blocked = await authorizeInvictaStudioJob(db, USER, 'browser_job');
    expect(blocked.allowed).toBe(false);
    expect(blocked.charged).toBe(0);
    if (!blocked.allowed) expect(blocked.reason).toBe('insufficient_credits');

    // A regular credit-pack purchase fills the REGULAR purse only.
    const granted = await grantInvictaCredits(db, {
      userId: USER,
      credits: 100,
      operation: 'credit_pack_purchase',
      source: 'purchase',
      idempotencyKey: 'order-lockdown-browser-1',
    });
    expect(granted.balance).toBe(100);
    expect(await getInvictaWorkCreditBalance(db, USER)).toBe(0);

    // The Browser is still stopped — regular credits cannot be spent
    // on Browser work, and the failed attempt charged nothing.
    const stillBlocked = await authorizeInvictaStudioJob(db, USER, 'browser_job');
    expect(stillBlocked.allowed).toBe(false);
    expect(stillBlocked.charged).toBe(0);
    if (!stillBlocked.allowed) expect(stillBlocked.reason).toBe('insufficient_credits');
    expect(await getInvictaCreditBalance(db, USER)).toBe(100);

    // Work credits land in the work purse through the same ledger path.
    const workGranted = await grantInvictaWorkCredits(db, {
      userId: USER,
      credits: 25,
      operation: 'work_credit_grant',
      source: 'adjustment',
    });
    expect(workGranted.balance).toBe(25);
    expect(await getInvictaCreditBalance(db, USER)).toBe(100);

    const gate = await authorizeInvictaStudioJob(db, USER, 'browser_job');
    expect(gate).toMatchObject({ allowed: true, charged: 5, balance: 20, isTrial: true });
    expect(purseBalance(db, 'invicta-work')).toBe(20);
    expect(purseBalance(db, 'invicta')).toBe(100);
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

describe('15. TAKE-AWAY — Pro / Business only (owner rulings, Dec 28, 2026)', () => {
  it('trial: no take-away, reason names the trial', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [trialSub(future(INVICTA_TRIAL.days))],
      user_app_credit_wallets: [wallet(INVICTA_TRIAL.credits), workWallet(INVICTA_TRIAL.workCredits)],
    });
    const takeAway = await getInvictaTakeAway(USER, db);
    expect(takeAway.allowed).toBe(false);
    expect(takeAway.status).toBe('trial');
    expect(takeAway.reason).toBe('trial');
    expect(takeAway.upgradeUrl).toBeTruthy();
  });

  it('Personal (the regular tier): no take-away — a qualifying plan is required', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [activeSub('invicta-personal')],
      user_app_credit_wallets: [wallet(60)],
    });
    const takeAway = await getInvictaTakeAway(USER, db);
    expect(takeAway.allowed).toBe(false);
    expect(takeAway.plan).toBe('invicta-personal');
    expect(takeAway.reason).toBe('plan_required');
    expect(takeAway.upgradeUrl).toBeTruthy();
  });

  it('Pro: take-away allowed', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [activeSub('invicta-pro')],
      user_app_credit_wallets: [wallet(250)],
    });
    const takeAway = await getInvictaTakeAway(USER, db);
    expect(takeAway).toMatchObject({ allowed: true, plan: 'invicta-pro', status: 'active' });
  });

  it('Business: take-away allowed', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [activeSub('invicta-business')],
      user_app_credit_wallets: [wallet(700)],
    });
    const takeAway = await getInvictaTakeAway(USER, db);
    expect(takeAway).toMatchObject({ allowed: true, plan: 'invicta-business', status: 'active' });
  });

  it('pay-as-you-go credit standing is NOT a subscription: no take-away', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [trialSub(past())],
      user_app_credit_wallets: [wallet(0, 25)],
    });
    await grantInvictaCredits(db, {
      userId: USER,
      credits: 25,
      operation: 'credit_pack_purchase',
      source: 'purchase',
      idempotencyKey: 'order-takeaway-1',
    });
    const access = await getInvictaAccess(USER, db);
    expect(access).toMatchObject({ allowed: true, status: 'credits' });
    const takeAway = await getInvictaTakeAway(USER, db);
    expect(takeAway.allowed).toBe(false);
    expect(takeAway.reason).toBe('plan_required');
  });

  it('no subscription at all: no take-away', async () => {
    const db = makeFakeDb({ ...customerProfile });
    const takeAway = await getInvictaTakeAway(USER, db);
    expect(takeAway.allowed).toBe(false);
  });

  it('platform admin: take-away allowed (operates the platform itself)', async () => {
    const db = makeFakeDb({ profiles: [{ id: USER, role: 'admin' }] });
    const takeAway = await getInvictaTakeAway(USER, db);
    expect(takeAway).toMatchObject({ allowed: true, isAdmin: true });
  });
});

describe('16. TWO PURSES — grant/debit independence and the trial wiring', () => {
  it('granting or spending one purse never moves the other; the work purse stops at zero', async () => {
    const db = makeFakeDb({ ...customerProfile });

    const regular = await grantInvictaCredits(db, {
      userId: USER,
      credits: 50,
      operation: 'credit_pack_purchase',
      source: 'purchase',
    });
    expect(regular.balance).toBe(50);
    expect(await getInvictaWorkCreditBalance(db, USER)).toBe(0);

    const work = await grantInvictaWorkCredits(db, {
      userId: USER,
      credits: 25,
      operation: 'work_credit_grant',
      source: 'adjustment',
    });
    expect(work.balance).toBe(25);
    expect(await getInvictaCreditBalance(db, USER)).toBe(50);

    const workDebit = await debitInvictaWorkCredits(db, { userId: USER, credits: 5, operation: 'browser_job' });
    expect(workDebit).toMatchObject({ success: true, balance: 20 });
    expect(await getInvictaCreditBalance(db, USER)).toBe(50);

    const regularDebit = await debitInvictaCredits(db, { userId: USER, credits: 2, operation: 'studio_job' });
    expect(regularDebit).toMatchObject({ success: true, balance: 48 });
    expect(await getInvictaWorkCreditBalance(db, USER)).toBe(20);

    // The work purse stops at zero like the regular purse does.
    const tooMuch = await debitInvictaWorkCredits(db, { userId: USER, credits: 21, operation: 'browser_job' });
    expect(tooMuch.success).toBe(false);
    expect(await getInvictaWorkCreditBalance(db, USER)).toBe(20);
  });

  it('both trial-grant paths grant the work purse from the same constants (20 + 5, exactly once each)', () => {
    // The trial grant is executed by two code paths (normal start and
    // held-trial activation); both must grant the work purse through
    // the split constants, under the work slug, beside the regular
    // grant — this pins the wiring the SQL wallet RPC then makes
    // exactly-once per purse.
    for (const rel of ['lib/trial/start-app-trial.ts', 'lib/invicta/trial-hold.ts']) {
      const source = readFileSync(join(process.cwd(), rel), 'utf8');
      expect(source).toContain('INVICTA_WORK_CREDIT_APP_SLUG');
      expect(source).toContain('INVICTA_TRIAL.workCredits');
      expect(source).toContain('INVICTA_TRIAL.credits');
    }
    expect(INVICTA_TRIAL.credits + INVICTA_TRIAL.workCredits).toBe(25);
  });
});

describe('17. FAULT CLASSIFICATION — Invicta-fault failures refund, customer-fault keeps the charge', () => {
  it('classifies representative codes from every lane', () => {
    // Invicta's fault — engine / provider / infrastructure.
    expect(invictaFailureFault('INVICTA_GENERAL_PROVIDER_REQUEST_FAILED')).toBe('invicta');
    expect(invictaFailureFault('INVICTA_GENERAL_COMMIT_UNVERIFIED')).toBe('invicta');
    expect(invictaFailureFault('INVICTA_PLATFORM_READBACK_UNVERIFIED')).toBe('invicta');
    expect(invictaFailureFault('INVICTA_PLATFORM_INVALID_MODEL_OUTPUT')).toBe('invicta');
    expect(invictaFailureFault('INVICTA_BROWSER_RUNTIME_UNAVAILABLE')).toBe('invicta');
    expect(invictaFailureFault('INVICTA_BROWSER_PLANNER_FAILED')).toBe('invicta');
    // The customer's fault — their repo, inputs, approvals, aborts.
    expect(invictaFailureFault('INVICTA_GENERAL_PROTECTED_BRANCH')).toBe('customer');
    expect(invictaFailureFault('INVICTA_GENERAL_REPOSITORY_OWNER_MISMATCH')).toBe('customer');
    expect(invictaFailureFault('INVICTA_PLATFORM_JOB_IDENTITY_INVALID')).toBe('customer');
    expect(invictaFailureFault('INVICTA_BROWSER_TASK_CANCELLED')).toBe('customer');
    expect(invictaFailureFault('INVICTA_BROWSER_APPROVAL_REQUIRED')).toBe('customer');
    // Genuinely ambiguous — named unknown, never guessed into a bucket.
    expect(invictaFailureFault('INVICTA_BROWSER_EXECUTION_FAILED')).toBe('unknown');
    // Convergence exhaustion is Invicta's fault (Dec 30, 2026): a
    // bounded platform loop that ends without a valid result failed
    // on Invicta's side of the line, so its settle refunds.
    expect(invictaFailureFault('INVICTA_GENERAL_NO_VALID_CHANGE')).toBe('invicta');
    expect(invictaFailureFault('INVICTA_BROWSER_STEP_BUDGET_EXHAUSTED')).toBe('invicta');
    expect(invictaFailureFault('INVICTA_PLATFORM_NO_VALID_CHANGE')).toBe('invicta');
    expect(invictaFailureFault('INVICTA_CANDIDATE_NO_VALID_CHANGE')).toBe('invicta');
    expect(invictaFailureFault('INVICTA_GENERAL_UNLISTED_FUTURE_CODE')).toBe('unknown');
    expect(invictaFailureFault(null)).toBe('unknown');
    expect(invictaFailureFault('')).toBe('unknown');
  });

  it('the SQL classifier in the migration carries the same table (no drift between the two)', () => {
    const migrationsDir = join(process.cwd(), 'supabase', 'migrations');
    const names = readdirSync(migrationsDir).filter((name) => name.endsWith('.sql'));
    expect(names.some((name) => name.includes('invicta_fault_refunds'))).toBe(true);
    // The classifier's effective text is the union of every migration
    // that defines it (a later migration may recreate the function);
    // parity is checked against that union, not one file's snapshot.
    const sql = names
      .map((name) => readFileSync(join(migrationsDir, name), 'utf8'))
      .filter((text) => text.includes('invicta_failure_fault'))
      .join('\n');
    expect(sql).toContain('invicta_failure_fault');
    for (const reason of Object.keys(INVICTA_FAILURE_FAULT)) {
      expect(sql).toContain(`'${reason}'`);
    }
  });
});

describe('18. UPGRADE PROMPT — fires for trial + Personal with a deliverable; never gates work', () => {
  it('the predicate matrix', () => {
    // Fires: can work, cannot take away, has a completed deliverable.
    expect(shouldPromptTakeAwayUpgrade({ accessAllowed: true, takeAwayAllowed: false, completedDeliverables: 1 })).toBe(true);
    expect(shouldPromptTakeAwayUpgrade({ accessAllowed: true, takeAwayAllowed: false, completedDeliverables: 5 })).toBe(true);
    // Not before the first completed deliverable.
    expect(shouldPromptTakeAwayUpgrade({ accessAllowed: true, takeAwayAllowed: false, completedDeliverables: 0 })).toBe(false);
    // Never for Pro / Business (take-away already theirs).
    expect(shouldPromptTakeAwayUpgrade({ accessAllowed: true, takeAwayAllowed: true, completedDeliverables: 3 })).toBe(false);
    // Never for a shut-down account (the wall owns that moment).
    expect(shouldPromptTakeAwayUpgrade({ accessAllowed: false, takeAwayAllowed: false, completedDeliverables: 3 })).toBe(false);
  });

  it('a trial account that qualifies for the prompt still runs studio jobs — the prompt never blocks work', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [trialSub(future(INVICTA_TRIAL.days))],
      user_app_credit_wallets: [wallet(INVICTA_TRIAL.credits), workWallet(INVICTA_TRIAL.workCredits)],
    });
    const access = await getInvictaAccess(USER, db);
    const takeAway = await getInvictaTakeAway(USER, db);
    expect(
      shouldPromptTakeAwayUpgrade({
        accessAllowed: access.allowed,
        takeAwayAllowed: takeAway.allowed,
        completedDeliverables: 1,
      }),
    ).toBe(true);
    const gate = await authorizeInvictaStudioJob(db, USER, 'studio_job');
    expect(gate).toMatchObject({ allowed: true, charged: 2 });
  });

  it('a Personal account that qualifies for the prompt still runs studio jobs', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [activeSub('invicta-personal')],
      user_app_credit_wallets: [wallet(60)],
    });
    const access = await getInvictaAccess(USER, db);
    const takeAway = await getInvictaTakeAway(USER, db);
    expect(takeAway.allowed).toBe(false);
    expect(
      shouldPromptTakeAwayUpgrade({
        accessAllowed: access.allowed,
        takeAwayAllowed: takeAway.allowed,
        completedDeliverables: 2,
      }),
    ).toBe(true);
    const gate = await authorizeInvictaStudioJob(db, USER, 'studio_job');
    expect(gate).toMatchObject({ allowed: true, charged: 2 });
  });
});

const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();

function planRow(slug: string, creditsMonthly: number, weekly = 25, workWeekly = 25): Row {
  return {
    slug,
    name: slug,
    monthly_price: 60,
    active: true,
    limits: {
      app_slug: 'invicta',
      credits_monthly: creditsMonthly,
      weekly_refill_to: weekly,
      work_weekly_refill_to: workWeekly,
    },
  };
}

const bothPlans = {
  subscription_plans: [planRow('invicta-pro', 250), planRow('invicta-business', 700)],
};

function replenishSub(plan: string, startDaysAgo = 10, endDays = 20): Row {
  return {
    id: 'sub-1',
    user_id: USER,
    app_slug: 'invicta',
    plan,
    status: 'active',
    trial_ends_at: null,
    current_period_start: daysAgo(startDaysAgo),
    current_period_end: future(endDays),
    stripe_subscription_id: null,
  };
}

const replenishLedger = (db: any) =>
  (db.store.get('user_app_credit_ledger') ?? []).filter(
    (row: Row) => row.operation === 'weekly_credit_replenish',
  );
const alertRows = (db: any) => db.store.get('invicta_credit_alerts') ?? [];

describe('19. WEEKLY REPLENISH — Pro / Business refill to 25 per purse, once a week (owner rulings, Dec 28, 2026)', () => {
  it('the audience is Pro and Business only, and the refill math is difference-only', () => {
    expect(INVICTA_REPLENISH_PLANS).toEqual(['invicta-pro', 'invicta-business']);
    expect(invictaRefillDifference(5, 25)).toBe(20);
    expect(invictaRefillDifference(0, 25)).toBe(25);
    expect(invictaRefillDifference(24, 25)).toBe(1);
    expect(invictaRefillDifference(25, 25)).toBe(0);
    // Above the figure: nothing added — and a replenish never cuts down.
    expect(invictaRefillDifference(300, 25)).toBe(0);
    expect(invictaRefillDifference(700, 25)).toBe(0);
  });

  it('the cycle anchors on the subscription period start: due after one full week, next date one week on', () => {
    const now = new Date();
    const anchorDue = daysAgo(10);
    const due = invictaReplenishCycle(anchorDue, now);
    expect(due?.due).toBe(true);
    expect(due?.completedWeeks).toBe(1);
    expect(due?.weekKey).toBe('w1');
    expect(due?.nextReplenishAt.toISOString()).toBe(
      new Date(new Date(anchorDue).getTime() + 14 * 86_400_000).toISOString(),
    );
    const anchorNotYet = daysAgo(3);
    const notYet = invictaReplenishCycle(anchorNotYet, now);
    expect(notYet?.due).toBe(false);
    expect(notYet?.nextReplenishAt.toISOString()).toBe(
      new Date(new Date(anchorNotYet).getTime() + 7 * 86_400_000).toISOString(),
    );
    expect(invictaReplenishCycle(null, now)).toBeNull();
  });

  it('Pro, partial spend: both purses refill by the difference (5 → 25 regular, 0 → 25 work), ledger-written, alert recorded', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      ...bothPlans,
      user_app_subscriptions: [replenishSub('invicta-pro')],
      user_app_credit_wallets: [wallet(5), workWallet(0)],
    });

    const summary = await runInvictaWeeklyReplenish(db, new Date());
    expect(summary).toMatchObject({ examined: 1, replenished: 1, alertsCreated: 1, errors: 0 });

    expect(purseBalance(db, 'invicta')).toBe(25);
    expect(purseBalance(db, 'invicta-work')).toBe(25);

    const ledger = replenishLedger(db);
    expect(ledger).toHaveLength(2);
    expect(ledger.find((r: Row) => r.app_slug === 'invicta')).toMatchObject({
      credits_delta: 20,
      balance_after: 25,
      source: 'subscription',
    });
    expect(ledger.find((r: Row) => r.app_slug === 'invicta-work')).toMatchObject({
      credits_delta: 25,
      balance_after: 25,
      source: 'subscription',
    });
    for (const row of ledger) {
      expect(row.metadata.week_key).toBe('w1');
      expect(row.metadata.refill_to).toBe(25);
      expect(row.metadata.idempotency_key).toContain(':w1:');
    }

    // The alert: the amounts that landed and the next replenish date.
    const alerts = alertRows(db);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      user_id: USER,
      kind: 'weekly_replenish',
      regular_added: 20,
      work_added: 25,
      regular_balance_after: 25,
      work_balance_after: 25,
      week_key: 'w1',
    });
    const seededAnchor = db.store.get('user_app_subscriptions')[0].current_period_start;
    expect(alerts[0].next_replenish_at).toBe(
      new Date(new Date(seededAnchor).getTime() + 14 * 86_400_000).toISOString(),
    );
    expect(alerts[0].message).toContain('We added 20 regular credits');
    expect(alerts[0].message).toContain('25 work credits');
    expect(alerts[0].message).toContain('Your next weekly replenish is on');
  });

  it('a week pays exactly once: a second run in the same week grants nothing, even after the customer spends down again', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      ...bothPlans,
      user_app_subscriptions: [replenishSub('invicta-pro')],
      user_app_credit_wallets: [wallet(5), workWallet(0)],
    });

    await runInvictaWeeklyReplenish(db, new Date());
    expect(replenishLedger(db)).toHaveLength(2);

    const second = await runInvictaWeeklyReplenish(db, new Date());
    expect(second.alertsCreated).toBe(0);
    expect(replenishLedger(db)).toHaveLength(2);
    expect(alertRows(db)).toHaveLength(1);
    expect(purseBalance(db, 'invicta')).toBe(25);

    // The customer spends the refill down; the same week does not pay again.
    db.store.get('user_app_credit_wallets').find((w: Row) => w.app_slug === 'invicta').balance = 3;
    await runInvictaWeeklyReplenish(db, new Date());
    expect(purseBalance(db, 'invicta')).toBe(3);
    expect(replenishLedger(db)).toHaveLength(2);
    expect(alertRows(db)).toHaveLength(1);
  });

  it('at or above the figure the replenish adds nothing and never cuts a balance down (anniversary / pack credits are safe)', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      ...bothPlans,
      user_app_subscriptions: [replenishSub('invicta-business')],
      // 300 regular = the 700 anniversary allotment partly spent plus
      // pack credits; 25 work = exactly at the figure.
      user_app_credit_wallets: [wallet(300), workWallet(25)],
    });

    const summary = await runInvictaWeeklyReplenish(db, new Date());
    expect(summary.alertsCreated).toBe(0);
    expect(purseBalance(db, 'invicta')).toBe(300);
    expect(purseBalance(db, 'invicta-work')).toBe(25);
    expect(replenishLedger(db)).toHaveLength(0);
    expect(alertRows(db)).toHaveLength(0);
  });

  it('Business refills to the same weekly 25 — the weekly figure is not the 700 plan allotment', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      ...bothPlans,
      user_app_subscriptions: [replenishSub('invicta-business')],
      user_app_credit_wallets: [wallet(10), workWallet(5)],
    });

    await runInvictaWeeklyReplenish(db, new Date());
    expect(purseBalance(db, 'invicta')).toBe(25);
    expect(purseBalance(db, 'invicta-work')).toBe(25);
    const ledger = replenishLedger(db);
    expect(ledger.find((r: Row) => r.app_slug === 'invicta')?.credits_delta).toBe(15);
    expect(ledger.find((r: Row) => r.app_slug === 'invicta-work')?.credits_delta).toBe(20);
  });

  it('Personal (the regular tier) never replenishes — no grants, no alert', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      ...bothPlans,
      user_app_subscriptions: [activeSub('invicta-personal')],
      user_app_credit_wallets: [wallet(3), workWallet(0)],
    });

    const summary = await runInvictaWeeklyReplenish(db, new Date());
    expect(summary.examined).toBe(0);
    expect(purseBalance(db, 'invicta')).toBe(3);
    expect(purseBalance(db, 'invicta-work')).toBe(0);
    expect(replenishLedger(db)).toHaveLength(0);
    expect(alertRows(db)).toHaveLength(0);
  });

  it('trial accounts never replenish — the trial grant (20 + 5) is one-time', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      ...bothPlans,
      user_app_subscriptions: [trialSub(future(INVICTA_TRIAL.days))],
      user_app_credit_wallets: [wallet(INVICTA_TRIAL.credits), workWallet(INVICTA_TRIAL.workCredits)],
    });

    const summary = await runInvictaWeeklyReplenish(db, new Date());
    expect(summary.examined).toBe(0);
    expect(purseBalance(db, 'invicta')).toBe(INVICTA_TRIAL.credits);
    expect(purseBalance(db, 'invicta-work')).toBe(INVICTA_TRIAL.workCredits);
    expect(replenishLedger(db)).toHaveLength(0);
    expect(alertRows(db)).toHaveLength(0);
  });

  it('an expired paid period does not replenish, and a subscription in its first week is not due yet', async () => {
    const expired = makeFakeDb({
      ...customerProfile,
      ...bothPlans,
      user_app_subscriptions: [replenishSub('invicta-pro', 40, -1)],
      user_app_credit_wallets: [wallet(0), workWallet(0)],
    });
    const expiredSummary = await runInvictaWeeklyReplenish(expired, new Date());
    expect(expiredSummary.replenished).toBe(0);
    expect(replenishLedger(expired)).toHaveLength(0);

    const young = makeFakeDb({
      ...customerProfile,
      ...bothPlans,
      user_app_subscriptions: [replenishSub('invicta-pro', 3, 27)],
      user_app_credit_wallets: [wallet(0), workWallet(0)],
    });
    const youngSummary = await runInvictaWeeklyReplenish(young, new Date());
    expect(youngSummary.skippedNotDue).toBe(1);
    expect(replenishLedger(young)).toHaveLength(0);
    expect(purseBalance(young, 'invicta')).toBe(0);
  });

  it('the following week pays again after a spend — a new week key, a second alert', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      ...bothPlans,
      user_app_subscriptions: [replenishSub('invicta-pro')],
      user_app_credit_wallets: [wallet(0), workWallet(0)],
    });

    await runInvictaWeeklyReplenish(db, new Date());
    expect(purseBalance(db, 'invicta')).toBe(25);

    // A week later the customer has spent both purses down again.
    for (const w of db.store.get('user_app_credit_wallets')) w.balance = 0;
    const nextWeek = new Date(Date.now() + 7 * 86_400_000);
    const summary = await runInvictaWeeklyReplenish(db, nextWeek);
    expect(summary.alertsCreated).toBe(1);
    expect(purseBalance(db, 'invicta')).toBe(25);
    expect(purseBalance(db, 'invicta-work')).toBe(25);
    expect(replenishLedger(db)).toHaveLength(4);
    expect(alertRows(db)).toHaveLength(2);
    expect(alertRows(db)[1].week_key).toBe('w2');
  });

  it('the figures come from the plan record: a catalog change to 10 refills to 10, with no code change', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      subscription_plans: [planRow('invicta-pro', 250, 10, 10), planRow('invicta-business', 700)],
      user_app_subscriptions: [replenishSub('invicta-pro')],
      user_app_credit_wallets: [wallet(0), workWallet(0)],
    });

    await runInvictaWeeklyReplenish(db, new Date());
    expect(purseBalance(db, 'invicta')).toBe(10);
    expect(purseBalance(db, 'invicta-work')).toBe(10);
  });
});

describe('20. ZERO WORK CREDITS — the buy prompt (owner ruling, Dec 28, 2026)', () => {
  it('the call to action is plain and points at the pack surface', () => {
    expect(INVICTA_WORK_CREDITS_BUY_CTA.code).toBe('WORK_CREDITS_USED_UP');
    expect(INVICTA_WORK_CREDITS_BUY_CTA.label).toBe('Buy work credits');
    expect(INVICTA_WORK_CREDITS_BUY_CTA.url).toBe('/store/apps/invicta?reason=work-credits');
    expect(INVICTA_WORK_CREDITS_BUY_CTA.message).toContain('chatbot are not affected');
  });

  it('the balance-hit predicate: fires at zero for a customer who has used the Browser, never otherwise', () => {
    expect(shouldPromptBuyWorkCredits({ workCreditBalance: 0, hasUsedBrowser: true })).toBe(true);
    expect(shouldPromptBuyWorkCredits({ workCreditBalance: 0, hasUsedBrowser: false })).toBe(false);
    expect(shouldPromptBuyWorkCredits({ workCreditBalance: 1, hasUsedBrowser: true })).toBe(false);
    expect(shouldPromptBuyWorkCredits({ workCreditBalance: 5, hasUsedBrowser: true })).toBe(false);
  });

  it('a Browser attempt on an empty work purse is refused WITH the buy call to action — and regular work still runs', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [activeSub('invicta-pro')],
      user_app_credit_wallets: [wallet(250), workWallet(0, INVICTA_TRIAL.workCredits)],
    });

    const gate = await authorizeInvictaStudioJob(db, USER, 'browser_job');
    expect(gate.allowed).toBe(false);
    expect(gate.charged).toBe(0);
    if (!gate.allowed) {
      expect(gate.reason).toBe('insufficient_credits');
      expect(gate.buyUrl).toBe(INVICTA_WORK_CREDITS_BUY_CTA.url);
      expect(gate.error).toContain('work credits are used up');
    }
    expect(purseBalance(db, 'invicta')).toBe(250);

    // The chatbot / Studio side is not affected by the empty work purse.
    const studio = await authorizeInvictaStudioJob(db, USER, 'studio_job');
    expect(studio).toMatchObject({ allowed: true, charged: 2, balance: 248 });
  });

  it('the trial account whose 5 work credits ran out gets the same buy prompt on a Browser attempt', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [trialSub(future(INVICTA_TRIAL.days))],
      user_app_credit_wallets: [wallet(INVICTA_TRIAL.credits), workWallet(0, INVICTA_TRIAL.workCredits)],
    });

    const gate = await authorizeInvictaStudioJob(db, USER, 'browser_job');
    expect(gate.allowed).toBe(false);
    if (!gate.allowed) {
      expect(gate.reason).toBe('insufficient_credits');
      expect(gate.buyUrl).toBe(INVICTA_WORK_CREDITS_BUY_CTA.url);
    }
    const studio = await authorizeInvictaStudioJob(db, USER, 'studio_job');
    expect(studio).toMatchObject({ allowed: true, charged: 2 });
  });

  it('a regular-purse refusal carries NO work-credit buy prompt — the prompt belongs to the work purse', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      user_app_subscriptions: [activeSub('invicta-personal')],
      user_app_credit_wallets: [wallet(1)],
    });

    const gate = await authorizeInvictaStudioJob(db, USER, 'studio_job');
    expect(gate.allowed).toBe(false);
    if (!gate.allowed) {
      expect(gate.reason).toBe('insufficient_credits');
      expect(gate.buyUrl).toBeUndefined();
    }
  });

  it('the Browser admission refusal carries the same call to action (wiring pin)', () => {
    const source = readFileSync(
      join(process.cwd(), 'lib/invicta/customer-browser-admission.ts'),
      'utf8',
    );
    expect(source).toContain('INVICTA_WORK_CREDITS_BUY_CTA');
    expect(source).toContain("'INSUFFICIENT_CREDITS'");
    expect(source).toContain('Buy more work credits to keep using the Browser');
  });
});

describe('21. WEEKLY REPLENISH — schema and wiring pins', () => {
  it('the migration carries the plan figures (25 per purse, Pro / Business only) and the alerts table', () => {
    const migrationsDir = join(process.cwd(), 'supabase', 'migrations');
    const file = readdirSync(migrationsDir).find((name) => name.includes('invicta_weekly_replenish'));
    expect(file).toBeTruthy();
    const sql = readFileSync(join(migrationsDir, file as string), 'utf8');
    expect(sql).toContain('invicta_credit_alerts');
    expect(sql).toContain('weekly_refill_to');
    expect(sql).toContain('work_weekly_refill_to');
    expect(sql).toContain("'invicta-pro'");
    expect(sql).toContain("'invicta-business'");
    // The monthly allotments are a different figure and stay untouched:
    // this migration never writes credits_monthly.
    expect(sql).not.toMatch(/credits_monthly\s*[:=]/);
  });

  it('the plan catalog maps the weekly figures (a setting, not a constant)', () => {
    const source = readFileSync(join(process.cwd(), 'lib/invicta/plans.ts'), 'utf8');
    expect(source).toContain('weeklyRefillTo');
    expect(source).toContain('workWeeklyRefillTo');
    expect(source).toContain('weekly_refill_to');
    expect(source).toContain('work_weekly_refill_to');
  });

  it('the cron route runs the processor, and the scheduler workflow calls it daily', () => {
    const route = readFileSync(
      join(process.cwd(), 'apps/admin/app/api/cron/invicta-weekly-replenish/route.ts'),
      'utf8',
    );
    expect(route).toContain('runInvictaWeeklyReplenish');
    expect(route).toContain('cronHandler');
    const workflow = readFileSync(join(process.cwd(), '.github/workflows/cron-scheduler.yml'), 'utf8');
    expect(workflow).toContain('/api/cron/invicta-weekly-replenish');
  });
});

describe('22. WORK-CREDIT PACKS — her premium prices, the autopay deal, the replenish boundary (owner rulings, Dec 28, 2026)', () => {
  it('the pack catalog carries her premium prices: $2 per work credit, the deal exactly half', () => {
    expect(INVICTA_WORK_PACKS.map((p) => [p.slug, p.credits, p.priceCents, p.autopayPriceCents])).toEqual([
      ['invicta-work-credits-25', 25, 5000, 2500],
      ['invicta-work-credits-100', 100, 20000, 10000],
      ['invicta-work-credits-250', 250, 50000, 25000],
    ]);
    for (const pack of INVICTA_WORK_PACKS) {
      // $2 per work credit at the standard price — one Browser job
      // (5 work credits) costs the customer $10.
      expect(pack.priceCents / pack.credits).toBe(200);
      expect(pack.priceCents / pack.credits / 100).toBe(2);
      // The autopay deal is exactly half — never a rounded-down cousin.
      expect(pack.autopayPriceCents * 2).toBe(pack.priceCents);
    }
    expect(INVICTA_WORK_PACK_PURCHASE_OPERATION).toBe('work_credit_pack_purchase');
  });

  it('the migration seeds exactly those products — work purse, both prices on the row, regular packs untouched', () => {
    const migrationsDir = join(process.cwd(), 'supabase', 'migrations');
    const file = readdirSync(migrationsDir).find((name) => name.includes('invicta_work_credit_packs'));
    expect(file).toBeTruthy();
    const sql = readFileSync(join(migrationsDir, file as string), 'utf8');
    for (const pack of INVICTA_WORK_PACKS) {
      expect(sql).toContain(`'${pack.slug}'`);
      expect(sql).toContain(`"credits": ${pack.credits}`);
      expect(sql).toContain(`"autopay_price_cents": ${pack.autopayPriceCents}`);
      expect(sql).toContain(`, ${pack.priceCents},`);
    }
    expect(sql).toContain('"purse": "work"');
    expect(sql).toContain("'invicta-work-credits'");
    // The regular packs are a different shelf: this migration never
    // names them, so their $1 face value stands exactly as ruled.
    expect(sql).not.toContain("'invicta-credits-");
  });

  it('classifies packs by fulfillment metadata and reads the deal price off the product row', () => {
    const work = {
      metadata: { app_slug: 'invicta', kind: 'credit_pack', purse: 'work', credits: 100, autopay_price_cents: 10000 },
    };
    const regular = { metadata: { app_slug: 'invicta', kind: 'credit_pack', credits: 100 } };
    const noDealPrice = {
      metadata: { app_slug: 'invicta', kind: 'credit_pack', purse: 'work', credits: 25 },
    };
    expect(isWorkCreditPackProduct(work)).toBe(true);
    expect(isWorkCreditPackProduct(regular)).toBe(false);
    expect(isWorkCreditPackProduct({ metadata: {} })).toBe(false);
    expect(workPackAutopayUnitPriceCents(work)).toBe(10000);
    expect(workPackAutopayUnitPriceCents(regular)).toBe(null);
    // A work-pack row without a usable deal price simply stands at
    // its standard price — the deal never invents a number.
    expect(workPackAutopayUnitPriceCents(noDealPrice)).toBe(null);
  });

  it('the deal belongs to automatic drafts only: an active paid subscription, or a live automatic schedule', async () => {
    // Active paid subscription — any of her three plans qualifies.
    for (const plan of ['invicta-personal', 'invicta-pro', 'invicta-business']) {
      const db = makeFakeDb({ user_app_subscriptions: [activeSub(plan)] });
      expect(await getInvictaAutopayDeal(db, USER)).toEqual({ active: true, via: 'subscription' });
    }
    // A trial is not a billing relationship — no deal.
    const trialDb = makeFakeDb({ user_app_subscriptions: [trialSub(future())] });
    expect(await getInvictaAutopayDeal(trialDb, USER)).toEqual({ active: false, via: null });
    // An inactive subscription — no deal.
    const inactiveDb = makeFakeDb({
      user_app_subscriptions: [{ ...activeSub('invicta-pro'), status: 'inactive' }],
    });
    expect(await getInvictaAutopayDeal(inactiveDb, USER)).toEqual({ active: false, via: null });
    // An "active" row whose paid period has already ended — no deal.
    const lapsedDb = makeFakeDb({
      user_app_subscriptions: [{ ...activeSub('invicta-pro'), current_period_end: past() }],
    });
    expect(await getInvictaAutopayDeal(lapsedDb, USER)).toEqual({ active: false, via: null });
    // No subscription at all — no deal.
    const noneDb = makeFakeDb({});
    expect(await getInvictaAutopayDeal(noneDb, USER)).toEqual({ active: false, via: null });

    const schedule = (overrides: Row = {}): Row => ({
      id: 'sched-1',
      customer_external_key: `user:${USER}`,
      canonical_product_key: 'individual-app-invicta',
      fulfillment_type: 'individual_app_subscription',
      status: 'active',
      collection_mode: 'automatic',
      provider_status: 'active',
      ...overrides,
    });
    // A live automatic-collection schedule qualifies on its own.
    const autoDb = makeFakeDb({ billing_schedules: [schedule()] });
    expect(await getInvictaAutopayDeal(autoDb, USER)).toEqual({ active: true, via: 'automatic_schedule' });
    // A manual-invoice schedule is the opposite of automatic drafts.
    const manualDb = makeFakeDb({
      billing_schedules: [schedule({ collection_mode: 'manual_invoice', provider_status: 'not_configured' })],
    });
    expect(await getInvictaAutopayDeal(manualDb, USER)).toEqual({ active: false, via: null });
    // An automatic schedule still awaiting the customer's approval is not drafting yet.
    const pendingDb = makeFakeDb({
      billing_schedules: [schedule({ provider_status: 'approval_pending' })],
    });
    expect(await getInvictaAutopayDeal(pendingDb, USER)).toEqual({ active: false, via: null });
    // Another customer's schedule never qualifies this customer.
    const otherDb = makeFakeDb({
      billing_schedules: [schedule({ customer_external_key: 'user:someone-else' })],
    });
    expect(await getInvictaAutopayDeal(otherDb, USER)).toEqual({ active: false, via: null });

    // Fails closed: a billing-store error reads as no deal (the
    // openly-stated standard price), never as a broken checkout.
    const brokenDb: any = {
      from() {
        throw new Error('billing store unavailable');
      },
    };
    expect(await getInvictaAutopayDeal(brokenDb, USER)).toEqual({ active: false, via: null });
  });

  it('the checkout discount halves work-pack lines only, per unit, and only when the deal is active', () => {
    const lines = [
      { unitPriceCents: 5000, autopayUnitPriceCents: 2500, quantity: 2 },
      { unitPriceCents: 10000, autopayUnitPriceCents: null, quantity: 1 },
      { unitPriceCents: 20000, autopayUnitPriceCents: 10000, quantity: 1 },
    ];
    // 2 × (5000−2500) + 0 (a regular pack carries no deal price) + 1 × (20000−10000).
    expect(sumWorkPackAutopayDiscountCents(lines, true)).toBe(15000);
    expect(sumWorkPackAutopayDiscountCents(lines, false)).toBe(0);
    expect(sumWorkPackAutopayDiscountCents([], true)).toBe(0);
    // A deal price at or above the standard price discounts nothing —
    // the discount can never go negative.
    expect(
      sumWorkPackAutopayDiscountCents(
        [{ unitPriceCents: 2500, autopayUnitPriceCents: 2500, quantity: 3 }],
        true,
      ),
    ).toBe(0);
    expect(
      sumWorkPackAutopayDiscountCents(
        [{ unitPriceCents: 2500, autopayUnitPriceCents: 5000, quantity: 3 }],
        true,
      ),
    ).toBe(0);
  });

  it('a work-pack purchase and the weekly refill never stack: the refill reads the pack balance and tops up to 25, once', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      ...bothPlans,
      user_app_subscriptions: [replenishSub('invicta-pro')],
      user_app_credit_wallets: [wallet(25), workWallet(0)],
    });

    // The customer buys the 250 pack mid-week (the exact grant call
    // fulfillment makes for a work pack — §22's commerce sibling pins
    // fulfillment itself): work purse 0 → 250 under its own operation.
    await grantInvictaWorkCredits(db, {
      userId: USER,
      credits: 250,
      operation: INVICTA_WORK_PACK_PURCHASE_OPERATION,
      source: 'purchase',
      idempotencyKey: 'invicta-order:order-22:prod-work-250',
      metadata: { order_id: 'order-22', product_slug: 'invicta-work-credits-250', purse: 'work' },
    });
    expect(purseBalance(db, 'invicta-work')).toBe(250);
    expect(purseBalance(db, 'invicta')).toBe(25);

    // The week's replenish: the work purse is far above the 25 figure,
    // so it adds nothing and cuts nothing — pack credits are safe from
    // the refill, and the refill does not pretend the pack was its own.
    const summary = await runInvictaWeeklyReplenish(db, new Date());
    expect(summary.errors).toBe(0);
    expect(purseBalance(db, 'invicta-work')).toBe(250);
    expect(replenishLedger(db).filter((r: Row) => r.app_slug === 'invicta-work')).toHaveLength(0);

    // The pack grant is on the ledger under its own operation and its
    // own key — never under a replenish week key.
    const packRows = (db.store.get('user_app_credit_ledger') ?? []).filter(
      (r: Row) => r.operation === INVICTA_WORK_PACK_PURCHASE_OPERATION,
    );
    expect(packRows).toHaveLength(1);
    expect(packRows[0]).toMatchObject({ app_slug: 'invicta-work', credits_delta: 250, source: 'purchase' });
    expect(packRows[0].metadata.idempotency_key).not.toContain('invicta-weekly-replenish');
  });

  it('the reverse order also holds: a small pack purchase does not consume the week\u2019s refill — the refill tops the combined balance up to 25', async () => {
    const db = makeFakeDb({
      ...customerProfile,
      ...bothPlans,
      user_app_subscriptions: [replenishSub('invicta-pro')],
      user_app_credit_wallets: [wallet(25), workWallet(0)],
    });

    // Buy 10 work credits' worth of pack first (balance 0 → 10).
    await grantInvictaWorkCredits(db, {
      userId: USER,
      credits: 10,
      operation: INVICTA_WORK_PACK_PURCHASE_OPERATION,
      source: 'purchase',
      idempotencyKey: 'invicta-order:order-23:prod-work-25',
      metadata: { order_id: 'order-23', product_slug: 'invicta-work-credits-25', purse: 'work' },
    });
    expect(purseBalance(db, 'invicta-work')).toBe(10);

    // The refill still pays this week — the difference to 25 (15), not
    // a second full 25 stacked on top of the purchase.
    await runInvictaWeeklyReplenish(db, new Date());
    expect(purseBalance(db, 'invicta-work')).toBe(25);
    const workRefills = replenishLedger(db).filter((r: Row) => r.app_slug === 'invicta-work');
    expect(workRefills).toHaveLength(1);
    expect(workRefills[0].credits_delta).toBe(15);

    // And the week is now paid: spending down and re-running pays nothing.
    db.store.get('user_app_credit_wallets').find((w: Row) => w.app_slug === 'invicta-work').balance = 4;
    await runInvictaWeeklyReplenish(db, new Date());
    expect(purseBalance(db, 'invicta-work')).toBe(4);
    expect(replenishLedger(db).filter((r: Row) => r.app_slug === 'invicta-work')).toHaveLength(1);
  });

  it('the checkout route applies the deal server-side and records it on the order', () => {
    const route = readFileSync(
      join(process.cwd(), 'apps/marketing/app/api/store/cart-checkout/route.ts'),
      'utf8',
    );
    expect(route).toContain('getInvictaAutopayDeal');
    expect(route).toContain('sumWorkPackAutopayDiscountCents');
    expect(route).toContain('autopay_unit_price_cents');
    expect(route).toContain('autopayDealApplied');
    // The fulfillment branch routes work packs to the work purse only.
    const fulfillment = readFileSync(join(process.cwd(), 'lib/invicta/fulfillment.ts'), 'utf8');
    expect(fulfillment).toContain("metadata.purse === 'work'");
    expect(fulfillment).toContain('grantInvictaWorkCredits');
    expect(fulfillment).toContain("'work_credit_pack_purchase'");
  });
});

describe('23. REPLAY VIEW — the two-pane demonstration, the closed customer path, the blank-page gate (owner orders, Dec 28, 2026)', () => {
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');

  it('the platform lane is inside the customer execution scope (the root fix)', () => {
    expect(INVICTA_CUSTOMER_EXECUTION_KINDS).toContain('platform_job');
    expect(INVICTA_CUSTOMER_RUN_FILTER).toContain('platform_job');
    // The executor-side drain already knew all five kinds; the
    // customer scope now names the same lane the drain settles.
    const drain = read('lib/devstudio/studio-step-drain.ts');
    expect(drain).toContain("'platform_job'");
  });

  it('the replay feed is owner-scoped and reads the lane ledger + the job bucket folder', () => {
    const feed = read('lib/invicta/replay-feed.ts');
    expect(feed).toContain('getInvictaLiveFeed');
    expect(feed).toContain("from('invicta_platform_jobs')");
    expect(feed).toContain("eq('owner_id', userId)");
    expect(feed).toContain('INVICTA_PLATFORM_BUCKET');
    expect(feed).toContain('platformFilePath(userId, runId');
    const route = read('apps/marketing/app/api/apps/invicta/jobs/[runId]/replay/route.ts');
    expect(route).toContain('getInvictaReplayFeed');
    expect(route).toContain('getVerifiedUser');
  });

  it('the replay view is reachable from the chat thread and from the Studio job detail', () => {
    const chat = read('apps/marketing/components/invicta/InvictaChat.tsx');
    expect(chat).toContain('InvictaReplayView');
    expect(chat).toContain('Watch it build');
    const studio = read('apps/marketing/app/apps/invicta/studio/InvictaStudioApp.tsx');
    expect(studio).toContain('InvictaReplayView');
    const view = read('apps/marketing/components/invicta/InvictaReplayView.tsx');
    // Two panes, plain words, the demonstration pacing controls, and
    // the hands-on moment are all part of the surface.
    expect(view).toContain('The coding — written as you watch');
    expect(view).toContain('Your page — building on the right');
    expect(view).toContain('Skip to the finished page');
    expect(view).toContain('Your turn — try a change yourself');
    expect(view).toContain('assemblePreviewDocument');
  });

  it('the Library expands a staged platform job into per-file deliverables', () => {
    const hub = read('lib/invicta/hub.ts');
    expect(hub).toContain("from('invicta_platform_jobs')");
    expect(hub).toContain("artifactType: 'built_file'");
    expect(hub).toContain("eq('state', 'staged')");
  });

  it('the blank-page gate sits at the platform publish seam and fails Invicta-fault', () => {
    const executor = read('lib/invicta/customer-platform-executor.ts');
    expect(executor).toContain('assessStagedPage');
    expect(executor).toContain("fail('BLANK_DELIVERY')");
    // The gate runs BEFORE the staged receipt is recorded.
    expect(executor.indexOf('assessStagedPage')).toBeLessThan(executor.indexOf('recordStaged(job, receipt)'));
    expect(invictaFailureFault('INVICTA_PLATFORM_BLANK_DELIVERY')).toBe('invicta');
    const gate = read('lib/invicta/rendered-content.ts');
    expect(gate).toContain('visibleBodyText');
    expect(gate).toContain('stylesheetHidesPage');
  });
});
