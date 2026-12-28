// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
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

import { getInvictaPlan, getInvictaPlans } from '@/lib/invicta/plans';
import { authorizeInvictaStudioJob } from '@/lib/invicta/job-gate';
import { enforceInvictaCartAgreement } from '@/lib/invicta/checkout-gate';
import { fulfillInvictaStoreOrderItems } from '@/lib/invicta/fulfillment';

/**
 * Invicta commerce — behavior contract (Dec 23, 2026).
 *
 * A small in-memory Supabase fake exercises the real modules:
 *  - the plan catalog is read from the DB rows (her tiers), never from a
 *    code-side price list;
 *  - studio job creation is gated: no subscription -> denied, expired
 *    trial -> shut off, zero balance -> denied, entitled -> debited
 *    through the ledger RPC;
 *  - the cart agreement gate records the clickwrap acceptance BEFORE
 *    payment, and refuses Invicta purchases without it;
 *  - paid-order fulfillment grants credits with a ledger row and never
 *    grants twice for the same order.
 */

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const read = (rel: string) => readFileSync(join(repoRoot, rel), 'utf8');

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
const future = () => new Date(Date.now() + 7 * 86_400_000).toISOString();
const past = () => new Date(Date.now() - 86_400_000).toISOString();

const PLAN_ROWS: Row[] = [
  { slug: 'invicta-personal', name: 'Invicta Personal', monthly_price: 20, active: true, limits: { app_slug: 'invicta', credits_monthly: 60, parallel_sessions: 1, codebase_repos: 1, replay_retention_days: 30, live_apps: 1 } },
  { slug: 'invicta-pro', name: 'Invicta Pro', monthly_price: 60, active: true, limits: { app_slug: 'invicta', credits_monthly: 250, parallel_sessions: 3, codebase_repos: 5, replay_retention_days: 365, live_apps: 5 } },
  { slug: 'invicta-business', name: 'Invicta Business', monthly_price: 120, active: true, limits: { app_slug: 'invicta', credits_monthly: 700, parallel_sessions: 10, codebase_repos: 25, replay_retention_days: null, live_apps: 25, pooled_credits: true } },
];

describe('plan catalog — her tiers from the canonical DB source', () => {
  it('reads Personal $20 / Pro $60 / Business $120 with their credit allowances', async () => {
    const db = makeFakeDb({ subscription_plans: PLAN_ROWS });
    const plans = await getInvictaPlans(db);
    expect(plans.map((p) => [p.slug, p.priceMonthly, p.priceCents, p.creditsMonthly])).toEqual([
      ['invicta-personal', 20, 2000, 60],
      ['invicta-pro', 60, 6000, 250],
      ['invicta-business', 120, 12000, 700],
    ]);
    const pro = await getInvictaPlan(db, 'invicta-pro');
    expect(pro?.name).toBe('Invicta Pro');
  });

  it('carries no price list in code — the loader reads the catalog', () => {
    const loader = read('lib/invicta/plans.ts');
    expect(loader).not.toMatch(/priceMonthly:\s*(20|60|120)/);
    expect(loader).not.toMatch(/monthly_price:\s*(20|60|120)/);
    const migration = read('supabase/migrations/20261223210000_invicta_commerce.sql');
    for (const slug of ['invicta-personal', 'invicta-pro', 'invicta-business']) {
      expect(migration).toContain(`'${slug}'`);
    }
  });
});

describe('studio job gate — entitlement + metering before work runs', () => {
  it('denies a user with no subscription or trial', async () => {
    const db = makeFakeDb({ profiles: [{ id: USER, role: 'customer' }] });
    const gate = await authorizeInvictaStudioJob(db, USER);
    expect(gate.allowed).toBe(false);
    if (!gate.allowed) expect(gate.reason).toBe('subscription_required');
    expect(db.rpcCalls).toHaveLength(0);
  });

  it('shuts off an expired trial — no debit, no work', async () => {
    const db = makeFakeDb({
      profiles: [{ id: USER, role: 'customer' }],
      user_app_subscriptions: [
        { id: 'sub-1', user_id: USER, app_slug: 'invicta', plan: 'starter', status: 'trial', trial_ends_at: past(), current_period_start: past(), current_period_end: past(), stripe_subscription_id: null },
      ],
      user_app_credit_wallets: [
        { user_id: USER, app_slug: 'invicta', balance: 25, lifetime_granted: 25, lifetime_used: 0 },
      ],
    });
    const gate = await authorizeInvictaStudioJob(db, USER);
    expect(gate.allowed).toBe(false);
    if (!gate.allowed) expect(gate.reason).toBe('trial_expired');
    expect(db.rpcCalls.filter((c: Row) => c.fn === 'consume_app_credits')).toHaveLength(0);
    // The shared sync transitioned the record so the shutoff is durable.
    expect(db.store.get('user_app_subscriptions')[0].status).toBe('inactive');
  });

  it('debits a trial user through the ledger and lets the job run', async () => {
    const db = makeFakeDb({
      profiles: [{ id: USER, role: 'customer' }],
      user_app_subscriptions: [
        { id: 'sub-1', user_id: USER, app_slug: 'invicta', plan: 'starter', status: 'trial', trial_ends_at: future(), current_period_start: past(), current_period_end: future(), stripe_subscription_id: null },
      ],
      user_app_credit_wallets: [
        { user_id: USER, app_slug: 'invicta', balance: 25, lifetime_granted: 25, lifetime_used: 0 },
      ],
    });
    const gate = await authorizeInvictaStudioJob(db, USER);
    expect(gate).toMatchObject({ allowed: true, charged: 2, balance: 23, isTrial: true });
    const ledger = db.store.get('user_app_credit_ledger');
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ operation: 'studio_job', credits_delta: -2, balance_after: 23 });
  });

  it('denies an entitled subscriber whose balance is too low', async () => {
    const db = makeFakeDb({
      profiles: [{ id: USER, role: 'customer' }],
      user_app_subscriptions: [
        { id: 'sub-1', user_id: USER, app_slug: 'invicta', plan: 'invicta-pro', status: 'active', trial_ends_at: null, current_period_start: past(), current_period_end: future(), stripe_subscription_id: null },
      ],
      user_app_credit_wallets: [
        { user_id: USER, app_slug: 'invicta', balance: 1, lifetime_granted: 250, lifetime_used: 249 },
      ],
    });
    const gate = await authorizeInvictaStudioJob(db, USER);
    expect(gate.allowed).toBe(false);
    if (!gate.allowed) expect(gate.reason).toBe('insufficient_credits');
  });

  it('never meters platform admins', async () => {
    const db = makeFakeDb({ profiles: [{ id: USER, role: 'admin' }] });
    const gate = await authorizeInvictaStudioJob(db, USER);
    expect(gate).toMatchObject({ allowed: true, charged: 0 });
    expect(db.rpcCalls).toHaveLength(0);
  });
});

describe('cart agreement gate — no acceptance, no purchase', () => {
  const headers = new Headers({ 'user-agent': 'vitest' });
  const invictaProduct = { metadata: { app_slug: 'invicta', kind: 'credit_pack', credits: 100 } };
  const plainProduct = { metadata: {} };

  it('passes carts without Invicta items and records nothing', async () => {
    const db = makeFakeDb();
    const result = await enforceInvictaCartAgreement(db, {
      user: null,
      products: [plainProduct],
      agreementAccepted: undefined,
      signerName: null,
      headers,
    });
    expect(result).toEqual({ ok: true, hasInvictaItems: false, acceptanceRecorded: false });
    expect(db.store.get('license_agreement_acceptances') ?? []).toHaveLength(0);
  });

  it('refuses guest purchase of Invicta items', async () => {
    const db = makeFakeDb();
    const result = await enforceInvictaCartAgreement(db, {
      user: null,
      products: [invictaProduct],
      agreementAccepted: true,
      signerName: null,
      headers,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(401);
  });

  it('refuses an Invicta purchase without acceptance — and records nothing', async () => {
    const db = makeFakeDb();
    const result = await enforceInvictaCartAgreement(db, {
      user: { id: USER, email: 'buyer@example.com' },
      products: [invictaProduct],
      agreementAccepted: undefined,
      signerName: 'Buyer',
      headers,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(400);
    expect(db.store.get('license_agreement_acceptances') ?? []).toHaveLength(0);
  });

  it('refuses an Invicta purchase with the agreement but without the Terms Addendum — and records nothing', async () => {
    const db = makeFakeDb();
    const result = await enforceInvictaCartAgreement(db, {
      user: { id: USER, email: 'buyer@example.com' },
      products: [invictaProduct],
      agreementAccepted: true,
      addendumAccepted: undefined,
      signerName: 'Buyer',
      headers,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(400);
    expect(db.store.get('license_agreement_acceptances') ?? []).toHaveLength(0);
  });

  it('records the versioned acceptance before payment when accepted', async () => {
    const db = makeFakeDb();
    const result = await enforceInvictaCartAgreement(db, {
      user: { id: USER, email: 'buyer@example.com' },
      products: [invictaProduct],
      agreementAccepted: true,
      addendumAccepted: true,
      signerName: 'Buyer',
      headers,
    });
    expect(result).toEqual({ ok: true, hasInvictaItems: true, acceptanceRecorded: true });
    const rows = db.store.get('license_agreement_acceptances');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      user_id: USER,
      agreement_type: 'invicta_user_agreement',
      document_version: '1.0',
      acceptance_context: 'cart_checkout',
    });
    expect(rows[1]).toMatchObject({
      user_id: USER,
      agreement_type: 'invicta_terms_addendum',
      document_version: '1.0',
      acceptance_context: 'cart_checkout',
    });
  });
});

describe('paid-order fulfillment — credits land in the wallet, once', () => {
  it('grants a credit pack with a ledger row; a replay grants nothing twice', async () => {
    const db = makeFakeDb({
      products: [
        { id: 'prod-pack', slug: 'invicta-credits-100', metadata: { app_slug: 'invicta', kind: 'credit_pack', credits: 100 } },
      ],
    });
    const input = {
      userId: USER,
      orderId: 'order-1',
      items: [{ product_id: 'prod-pack', slug: 'invicta-credits-100', quantity: 2 }],
    };
    expect(await fulfillInvictaStoreOrderItems(db, input)).toEqual([]);
    const wallet = db.store.get('user_app_credit_wallets')[0];
    expect(wallet.balance).toBe(200);
    const ledger = db.store.get('user_app_credit_ledger');
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ operation: 'credit_pack_purchase', credits_delta: 200, balance_after: 200, source: 'purchase' });

    expect(await fulfillInvictaStoreOrderItems(db, input)).toEqual([]);
    expect(db.store.get('user_app_credit_wallets')[0].balance).toBe(200);
    expect(db.store.get('user_app_credit_ledger')).toHaveLength(1);
  });

  it('activates the subscription and monthly allowance for a plan product', async () => {
    const db = makeFakeDb({
      subscription_plans: PLAN_ROWS,
      products: [
        { id: 'prod-pro', slug: 'invicta-pro', metadata: { app_slug: 'invicta', kind: 'subscription', plan_slug: 'invicta-pro' } },
      ],
    });
    const failures = await fulfillInvictaStoreOrderItems(db, {
      userId: USER,
      orderId: 'order-2',
      items: [{ product_id: 'prod-pro', slug: 'invicta-pro', quantity: 1 }],
    });
    expect(failures).toEqual([]);
    const sub = db.store.get('user_app_subscriptions')[0];
    expect(sub).toMatchObject({ user_id: USER, app_slug: 'invicta', plan: 'invicta-pro', status: 'active' });
    expect(new Date(sub.current_period_end).getTime()).toBeGreaterThan(Date.now());
    expect(db.store.get('user_app_credit_wallets')[0].balance).toBe(250);
    expect(db.store.get('user_app_credit_ledger')[0]).toMatchObject({
      operation: 'subscription_credit_grant',
      credits_delta: 250,
      source: 'subscription',
    });
  });
});

describe('policy is shown at purchase time', () => {
  it('both checkout routes and the cart UI reference the agreement and refund policy', () => {
    const cartRoute = read('apps/marketing/app/api/store/cart-checkout/route.ts');
    const platformRoute = read('apps/marketing/app/api/store/platform-checkout/route.ts');
    const invictaRoute = read('apps/marketing/app/api/apps/invicta/checkout/route.ts');
    const cartView = read('components/store/StoreCartView.tsx');
    for (const source of [cartRoute, platformRoute, invictaRoute]) {
      expect(source).toContain('INVICTA_REFUND_POLICY_URL');
      expect(source).toContain('invictaAgreementReference');
    }
    expect(cartView).toContain('INVICTA_PURCHASE_DISCLOSURE');
    expect(cartView).toContain('INVICTA_USER_AGREEMENT_URL');
    expect(cartView).toContain('INVICTA_REFUND_POLICY_URL');
  });

  it('the agreement and policy pages render the canonical content modules', () => {
    const agreementPage = read('apps/marketing/app/legal/invicta-user-agreement/page.tsx');
    const policyPage = read('apps/marketing/app/legal/invicta-refund-policy/page.tsx');
    expect(agreementPage).toContain('INVICTA_USER_AGREEMENT_SECTIONS');
    expect(policyPage).toContain('INVICTA_REFUND_POLICY_SECTIONS');
    const policy = read('lib/invicta/refund-policy.ts');
    expect(policy).toContain('non-refundable');
  });

  it('the integrations page no longer advertises Stripe', () => {
    const page = read('apps/admin/app/integrations/page.tsx');
    expect(page).not.toContain("slug: 'stripe'");
    expect(page).not.toContain('STRIPE_SECRET_KEY');
  });
});

describe('work-credit pack fulfillment — the Browser\u2019s purse only (owner rulings, Dec 28, 2026)', () => {
  const WORK_PRODUCTS: Row[] = [
    { id: 'prod-work-25', slug: 'invicta-work-credits-25', metadata: { app_slug: 'invicta', kind: 'credit_pack', purse: 'work', credits: 25, autopay_price_cents: 2500 } },
    { id: 'prod-work-250', slug: 'invicta-work-credits-250', metadata: { app_slug: 'invicta', kind: 'credit_pack', purse: 'work', credits: 250, autopay_price_cents: 25000 } },
    { id: 'prod-pack-25', slug: 'invicta-credits-25', metadata: { app_slug: 'invicta', kind: 'credit_pack', credits: 25 } },
  ];

  it('grants a work pack to the WORK purse under its own operation; the regular purse is never created', async () => {
    const db = makeFakeDb({ products: WORK_PRODUCTS });
    const input = {
      userId: USER,
      orderId: 'order-w1',
      items: [{ product_id: 'prod-work-250', slug: 'invicta-work-credits-250', quantity: 1 }],
    };
    expect(await fulfillInvictaStoreOrderItems(db, input)).toEqual([]);
    const wallets = db.store.get('user_app_credit_wallets');
    expect(wallets).toHaveLength(1);
    expect(wallets[0]).toMatchObject({ app_slug: 'invicta-work', balance: 250 });
    const ledger = db.store.get('user_app_credit_ledger');
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({
      app_slug: 'invicta-work',
      operation: 'work_credit_pack_purchase',
      credits_delta: 250,
      balance_after: 250,
      source: 'purchase',
    });
    expect(ledger[0].metadata).toMatchObject({ purse: 'work', product_slug: 'invicta-work-credits-250' });

    // A replayed delivery grants nothing twice.
    expect(await fulfillInvictaStoreOrderItems(db, input)).toEqual([]);
    expect(db.store.get('user_app_credit_wallets')[0].balance).toBe(250);
    expect(db.store.get('user_app_credit_ledger')).toHaveLength(1);
  });

  it('a mixed order routes each pack to its own purse — no pooling in either direction', async () => {
    const db = makeFakeDb({ products: WORK_PRODUCTS });
    const failures = await fulfillInvictaStoreOrderItems(db, {
      userId: USER,
      orderId: 'order-w2',
      items: [
        { product_id: 'prod-work-25', slug: 'invicta-work-credits-25', quantity: 2 },
        { product_id: 'prod-pack-25', slug: 'invicta-credits-25', quantity: 1 },
      ],
    });
    expect(failures).toEqual([]);
    const wallets = db.store.get('user_app_credit_wallets');
    expect(wallets.find((w: Row) => w.app_slug === 'invicta-work')?.balance).toBe(50);
    expect(wallets.find((w: Row) => w.app_slug === 'invicta')?.balance).toBe(25);
    const ops = (db.store.get('user_app_credit_ledger') as Row[]).map((r) => [r.app_slug, r.operation, r.credits_delta]);
    expect(ops).toEqual([
      ['invicta-work', 'work_credit_pack_purchase', 50],
      ['invicta', 'credit_pack_purchase', 25],
    ]);
  });
});
