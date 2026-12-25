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

import {
  INVICTA_PLUGINS,
  INVICTA_TIER_PLAN_SLUGS,
  authorizeWebsiteBuilderPluginGeneration,
  getInvictaCustomerTier,
  getInvictaPlugin,
  getInvictaPluginStates,
  invictaTierForPlan,
  startWebsiteBuilderPluginTrial,
} from '@/lib/invicta/plugins';
import { WEBSITE_BUILDER_CREDIT_COSTS } from '@/lib/apps/website-builder-credit-policy';

/**
 * Invicta plugins — Elizabeth's model (Dec 25, 2026) as a behavior
 * contract:
 *  - the catalog lists every plugin to everyone, each with the plan
 *    it requires;
 *  - use is gated per plugin by minimum Invicta tier (the Website
 *    Builder sits on the top tier, Invicta Business);
 *  - a plugin trial is a defined free-credit allowance in the plugin
 *    app's own trial wallet — never the customer's paid Invicta
 *    balance;
 *  - when the allowance is used up, the only continuation the gate
 *    offers is the plugin's own subscription (no in-app credit draw).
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
  lt(column: string, value: unknown) {
    this.filters.push((row) => (row[column] as any) < (value as any));
    return this;
  }
  gte(column: string, value: unknown) {
    this.filters.push((row) => (row[column] as any) >= (value as any));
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
  const db: any = {
    store,
    from(table: string) {
      return new FakeQuery(store, table);
    },
    async rpc(fn: string, args: Row) {
      if (fn !== 'ensure_app_trial_wallet') {
        return { data: null, error: { message: `unexpected rpc ${fn}` } };
      }
      const wallets = store.get('user_app_credit_wallets') ?? [];
      const ledger = store.get('user_app_credit_ledger') ?? [];
      store.set('user_app_credit_wallets', wallets);
      store.set('user_app_credit_ledger', ledger);
      let wallet = wallets.find(
        (w) => w.user_id === args.p_user_id && w.app_slug === args.p_app_slug,
      );
      if (!wallet) {
        wallet = {
          user_id: args.p_user_id,
          app_slug: args.p_app_slug,
          balance: args.p_trial_credits,
          lifetime_granted: args.p_trial_credits,
          lifetime_used: 0,
        };
        wallets.push(wallet);
        ledger.push({
          user_id: args.p_user_id,
          app_slug: args.p_app_slug,
          operation: 'trial_grant',
          credits_delta: args.p_trial_credits,
          balance_after: args.p_trial_credits,
          source: 'trial',
          metadata: { grant: 'trial' },
          created_at: new Date().toISOString(),
        });
      }
      return { data: wallet.balance, error: null };
    },
  };
  return db;
}

const USER = 'user-1';
const future = () => new Date(Date.now() + 13 * 24 * 3600 * 1000).toISOString();
const past = () => new Date(Date.now() - 24 * 3600 * 1000).toISOString();

function seedFor(plan: string | null, status = 'active') {
  return {
    profiles: [{ id: USER, role: 'customer' }],
    user_app_subscriptions:
      plan === null
        ? []
        : [
            {
              id: 'sub-invicta',
              user_id: USER,
              app_slug: 'invicta',
              plan,
              status,
              trial_ends_at: status === 'trial' ? future() : null,
              current_period_start: past(),
              current_period_end: future(),
            },
          ],
  };
}

describe('plugin catalog', () => {
  it('assigns the Website Builder to the top tier (Invicta Business)', () => {
    const builder = getInvictaPlugin('website-builder');
    expect(builder).not.toBeNull();
    expect(builder!.availability).toBe('live');
    expect(builder!.minTier).toBe(3);
    expect(INVICTA_TIER_PLAN_SLUGS[builder!.minTier]).toBe('invicta-business');
    expect(builder!.productHref).toBe('/store/apps/website-builder');
  });

  it('prices the plugin trial in the builder\u2019s own trial credits — one full generation', () => {
    const builder = getInvictaPlugin('website-builder')!;
    expect(builder.primaryAction?.credits).toBe(
      WEBSITE_BUILDER_CREDIT_COSTS.initial_site_generation,
    );
    expect(builder.trialAllowanceCredits).toBe(builder.primaryAction!.credits);
  });

  it('gives every plugin a tier and keeps slugs unique', () => {
    const slugs = new Set<string>();
    for (const plugin of INVICTA_PLUGINS) {
      expect([2, 3]).toContain(plugin.minTier);
      expect(slugs.has(plugin.slug)).toBe(false);
      slugs.add(plugin.slug);
      if (plugin.availability !== 'live') {
        expect(plugin.primaryAction).toBeNull();
      }
    }
  });

  it('maps plan slugs to tiers and everything else to no tier', () => {
    expect(invictaTierForPlan('invicta-personal')).toBe(1);
    expect(invictaTierForPlan('invicta-pro')).toBe(2);
    expect(invictaTierForPlan('invicta-business')).toBe(3);
    expect(invictaTierForPlan('starter')).toBe(0);
    expect(invictaTierForPlan(null)).toBe(0);
    expect(invictaTierForPlan(undefined)).toBe(0);
  });
});

describe('tier gate', () => {
  it('reads the tier from the active paid Invicta subscription only', async () => {
    const business = makeFakeDb(seedFor('invicta-business'));
    expect((await getInvictaCustomerTier(USER, business)).tier).toBe(3);

    const personal = makeFakeDb(seedFor('invicta-personal'));
    expect((await getInvictaCustomerTier(USER, personal)).tier).toBe(1);

    // The Invicta free trial is not a plan: no tier, no plugin doors.
    const trial = makeFakeDb(seedFor('invicta-personal', 'trial'));
    expect((await getInvictaCustomerTier(USER, trial)).tier).toBe(0);

    const none = makeFakeDb(seedFor(null));
    expect((await getInvictaCustomerTier(USER, none)).tier).toBe(0);
  });

  it('shows the catalog to a Personal customer with the builder locked, and unlocks it on Business', async () => {
    const personal = makeFakeDb(seedFor('invicta-personal'));
    const personalStates = await getInvictaPluginStates(personal, personal, USER);
    const personalBuilder = personalStates.plugins.find((p) => p.plugin.slug === 'website-builder');
    expect(personalBuilder).toBeDefined();
    expect(personalBuilder!.unlocked).toBe(false);
    expect(personalBuilder!.requiredPlanName).toBe('Invicta Business');
    // A Pro-tier plugin is visible to the same customer, still locked.
    const personalCourses = personalStates.plugins.find((p) => p.plugin.slug === 'course-builder');
    expect(personalCourses!.unlocked).toBe(false);
    expect(personalCourses!.requiredPlanName).toBe('Invicta Pro');

    const business = makeFakeDb(seedFor('invicta-business'));
    const businessStates = await getInvictaPluginStates(business, business, USER);
    expect(
      businessStates.plugins.find((p) => p.plugin.slug === 'website-builder')!.unlocked,
    ).toBe(true);
    expect(
      businessStates.plugins.find((p) => p.plugin.slug === 'course-builder')!.unlocked,
    ).toBe(true);
  });

  it('refuses to start the builder trial below the top tier', async () => {
    const pro = makeFakeDb(seedFor('invicta-pro'));
    const result = await startWebsiteBuilderPluginTrial(pro, pro, USER);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('PLAN_TIER_REQUIRED');
      expect(result.requiredPlanName).toBe('Invicta Business');
    }
    expect(pro.store.get('invicta_plugin_trials') ?? []).toHaveLength(0);
  });
});

describe('plugin trial', () => {
  it('grants the allowance into the builder trial wallet — never the Invicta wallet', async () => {
    const db = makeFakeDb(seedFor('invicta-business'));
    const result = await startWebsiteBuilderPluginTrial(db, db, USER);
    expect(result.ok).toBe(true);

    const wallets = db.store.get('user_app_credit_wallets') ?? [];
    const builderWallet = wallets.find((w: Row) => w.app_slug === 'website-builder');
    expect(builderWallet?.balance).toBe(WEBSITE_BUILDER_CREDIT_COSTS.initial_site_generation);
    expect(wallets.find((w: Row) => w.app_slug === 'invicta')).toBeUndefined();

    const trials = db.store.get('invicta_plugin_trials') ?? [];
    expect(trials).toHaveLength(1);
    expect(trials[0].allowance_credits).toBe(
      WEBSITE_BUILDER_CREDIT_COSTS.initial_site_generation,
    );
    expect(trials[0].granted_credits).toBe(WEBSITE_BUILDER_CREDIT_COSTS.initial_site_generation);
    expect(trials[0].invicta_plan_slug).toBe('invicta-business');

    if (result.ok) {
      expect(result.state.trial?.status).toBe('active');
      expect(result.state.trial?.remainingCredits).toBe(
        WEBSITE_BUILDER_CREDIT_COSTS.initial_site_generation,
      );
    }
  });

  it('never grants twice: a second start returns the same trial untouched', async () => {
    const db = makeFakeDb(seedFor('invicta-business'));
    await startWebsiteBuilderPluginTrial(db, db, USER);
    const again = await startWebsiteBuilderPluginTrial(db, db, USER);
    expect(again.ok).toBe(true);
    const grants = (db.store.get('user_app_credit_ledger') ?? []).filter(
      (row: Row) => row.operation === 'trial_grant' && row.app_slug === 'website-builder',
    );
    expect(grants).toHaveLength(1);
  });
});

describe('generation gate', () => {
  it('opens for an active trial with allowance, and closes with the subscription doorway once the allowance is spent', async () => {
    const db = makeFakeDb(seedFor('invicta-business'));
    await startWebsiteBuilderPluginTrial(db, db, USER);

    const open = await authorizeWebsiteBuilderPluginGeneration(db, db, USER);
    expect(open.ok).toBe(true);

    // Spend the whole allowance in the builder's own ledger, as the
    // builder's atomic commit would when the generation completes.
    const cost = WEBSITE_BUILDER_CREDIT_COSTS.initial_site_generation;
    const wallet = (db.store.get('user_app_credit_wallets') ?? []).find(
      (w: Row) => w.app_slug === 'website-builder',
    );
    wallet.balance -= cost;
    (db.store.get('user_app_credit_ledger') ?? []).push({
      user_id: USER,
      app_slug: 'website-builder',
      operation: 'initial_site_generation',
      credits_delta: -cost,
      balance_after: wallet.balance,
      source: 'trial',
      metadata: {},
      created_at: new Date().toISOString(),
    });

    const closed = await authorizeWebsiteBuilderPluginGeneration(db, db, USER);
    expect(closed.ok).toBe(false);
    if (!closed.ok) {
      expect(closed.code).toBe('TRIAL_ALLOWANCE_EXHAUSTED');
      expect(closed.httpStatus).toBe(402);
      // The only continuation offered is the plugin's own subscription.
      expect(closed.subscriptionUrl).toBe('/store/apps/website-builder');
      expect(closed.upgradeUrl).toBeUndefined();
    }
  });

  it('refuses generation before the trial is started', async () => {
    const db = makeFakeDb(seedFor('invicta-business'));
    const gate = await authorizeWebsiteBuilderPluginGeneration(db, db, USER);
    expect(gate.ok).toBe(false);
    if (!gate.ok) expect(gate.code).toBe('TRIAL_NOT_STARTED');
  });

  it('refuses generation on a lower tier before any trial logic', async () => {
    const db = makeFakeDb(seedFor('invicta-personal'));
    const gate = await authorizeWebsiteBuilderPluginGeneration(db, db, USER);
    expect(gate.ok).toBe(false);
    if (!gate.ok) {
      expect(gate.code).toBe('PLAN_TIER_REQUIRED');
      expect(gate.httpStatus).toBe(403);
    }
  });
});
