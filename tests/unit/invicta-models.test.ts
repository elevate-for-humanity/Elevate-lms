import { describe, expect, it, vi } from 'vitest';
import {
  INVICTA_INTENSITIES,
  exactInvictaModelRoute,
  INVICTA_CANDIDATE_BUDGETS,
  INVICTA_MODELS,
  INVICTA_MODEL_RATES,
  invictaCreditRate,
  isInvictaIntensity,
  isInvictaModelId,
} from '@/lib/invicta/model-catalog';
import {
  INVICTA_ENVIRONMENTS,
  detectInvictaEnvironment,
  isInvictaEnvironmentId,
} from '@/lib/invicta/environments';
import {
  getInvictaPreferences,
  upsertInvictaPreferences,
  validateInvictaPreferencesPatch,
} from '@/lib/invicta/preferences';
import {
  checkInvictaSessionCapacity,
  countActiveInvictaSessions,
  getInvictaSessionLimit,
} from '@/lib/invicta/sessions';
import { authorizeInvictaStudioJob } from '@/lib/invicta/job-gate';
import { getInvictaAccess } from '@/lib/invicta/access';
import type { InvictaAccess } from '@/lib/invicta/access';

// The job gate resolves entitlement itself through getInvictaAccess;
// the metering tests stub that one seam so they exercise the gate's
// rate handling (the access rules themselves are covered by the
// lockdown suite against the real implementation).
vi.mock('@/lib/invicta/access', () => ({
  getInvictaAccess: vi.fn(),
}));

/**
 * Model / intensity / environment coverage for the Invicta standalone
 * app (Dec 24, 2026): the PROPOSED rate table's integrity and anchors,
 * rate-based metering through the real job gate (different models
 * debit differently; the ledger-facing RPC receives the selected
 * rate), preference persistence + isolation, environment detection,
 * and parallel-session capacity.
 *
 * Fakes model the same narrow admin-client surface the lockdown suite
 * uses (stateful tables + consume_app_credits wallet RPC).
 */

type Row = Record<string, unknown>;

function matches(row: Row, filters: Array<[string, unknown]>) {
  return filters.every(([key, value]) => {
    const cell = row[key];
    // jsonb containment (.contains): the cell object must carry every
    // key/value pair of the filter object.
    if (
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      cell !== null &&
      typeof cell === 'object' &&
      !Array.isArray(cell)
    ) {
      return Object.entries(value as Record<string, unknown>).every(
        ([k, v]) => (cell as Record<string, unknown>)[k] === v,
      );
    }
    return cell === value;
  });
}

class FakeQuery {
  private filters: Array<[string, unknown]> = [];
  private inFilters: Array<{ column: string; values: unknown[] }> = [];
  private notFilters: Array<{ column: string; values: string[] }> = [];
  private orderColumn: string | null = null;
  private head = false;
  private countMode = false;
  private singleMode = false;
  private limitN: number | null = null;

  constructor(
    private readonly state: FakeState,
    private readonly table: string,
  ) {}

  select(_columns?: string, options?: { count?: string; head?: boolean }) {
    if (options?.count === 'exact') this.countMode = true;
    if (options?.head) this.head = true;
    return this;
  }
  eq(column: string, value: unknown) {
    this.filters.push([column, value]);
    return this;
  }
  in(column: string, values: unknown[]) {
    // The job gate reads the emergency-stop control with
    // .in('scope', ['global', 'invicta']) (Dec 29, 2026); the fake
    // applies the same membership filter against its seeded rows.
    this.inFilters.push({ column, values });
    return this;
  }
  contains(column: string, value: Record<string, unknown>) {
    this.filters.push([column, value]);
    return this;
  }
  not(column: string, _operator: string, value: string) {
    // value arrives as "(completed,failed,canceled)"
    const inner = value.replace(/^\(|\)$/g, '');
    this.notFilters.push({ column, values: inner.split(',') });
    return this;
  }
  order(column: string) {
    this.orderColumn = column;
    return this;
  }
  limit(n: number) {
    this.limitN = n;
    return this;
  }
  maybeSingle() {
    this.singleMode = true;
    return this;
  }
  single() {
    this.singleMode = true;
    return this;
  }

  private rows(): Row[] {
    let rows = (this.state.tables[this.table] ?? []).filter((row) => matches(row, this.filters));
    for (const inFilter of this.inFilters) {
      rows = rows.filter((row) => inFilter.values.includes(row[inFilter.column]));
    }
    for (const notFilter of this.notFilters) {
      rows = rows.filter((row) => !notFilter.values.includes(String(row[notFilter.column])));
    }
    if (this.orderColumn) {
      const column = this.orderColumn;
      rows = [...rows].sort((a, b) => String(b[column] ?? '').localeCompare(String(a[column] ?? '')));
    }
    if (this.limitN !== null) rows = rows.slice(0, this.limitN);
    return rows;
  }

  then(resolve: (value: unknown) => void) {
    if (this.head && this.countMode) {
      resolve({ count: this.rows().length, error: null });
      return;
    }
    const rows = this.rows();
    if (this.singleMode) {
      resolve({ data: rows[0] ?? null, error: null });
      return;
    }
    resolve({ data: rows, error: null });
  }
}

type FakeState = {
  tables: Record<string, Row[]>;
  rpcCalls: Array<{ fn: string; args: Record<string, unknown> }>;
  wallet: number;
};

function makeFakeDb(seed: Partial<FakeState['tables']> = {}, wallet = 25) {
  const state: FakeState = { tables: { ...seed }, rpcCalls: [], wallet };
  const client = {
    from: (table: string) => {
      if (table === 'invicta_customer_preferences') {
        return new FakePreferencesQuery(state);
      }
      return new FakeQuery(state, table);
    },
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, args });
      if (fn === 'consume_app_credits') {
        const cost = Number(args.p_cost);
        if (state.wallet < cost) {
          return { data: { success: false, balance: state.wallet }, error: null };
        }
        state.wallet -= cost;
        return { data: { success: true, balance: state.wallet }, error: null };
      }
      if (fn === 'grant_app_credits') {
        state.wallet += Number(args.p_credits);
        return { data: { ok: true, balance_after: state.wallet }, error: null };
      }
      return { data: null, error: null };
    }),
  };
  return { client: client as never, state };
}

/** Preferences table needs select + upsert semantics. */
class FakePreferencesQuery extends FakeQuery {
  private upsertRow: Row | null = null;

  constructor(private readonly prefsState: FakeState) {
    super(prefsState, 'invicta_customer_preferences');
  }

  upsert(row: Row) {
    this.upsertRow = row;
    return this;
  }

  override then(resolve: (value: unknown) => void) {
    if (this.upsertRow) {
      const table = (this.prefsState.tables['invicta_customer_preferences'] ??= []);
      const index = table.findIndex((r) => r.user_id === this.upsertRow!.user_id);
      if (index >= 0) table[index] = { ...table[index], ...this.upsertRow };
      else table.push({ ...this.upsertRow });
      resolve({ data: null, error: null });
      return;
    }
    super.then(resolve);
  }
}

const trialAccess = (overrides: Partial<InvictaAccess> = {}): InvictaAccess => ({
  allowed: true,
  status: 'trial',
  plan: 'invicta-personal',
  isAdmin: false,
  ...overrides,
});

function stubAccess(access: InvictaAccess) {
  vi.mocked(getInvictaAccess).mockResolvedValue(access);
}

describe('model catalog integrity', () => {
  it('every model × intensity × kind combination has a positive integer rate', () => {
    for (const model of INVICTA_MODELS) {
      for (const intensity of INVICTA_INTENSITIES) {
        for (const kind of ['studio', 'browser'] as const) {
          const rate = invictaCreditRate(model.id, intensity.id, kind);
          expect(Number.isInteger(rate)).toBe(true);
          expect(rate).toBeGreaterThan(0);
        }
      }
    }
    expect(Object.keys(INVICTA_MODEL_RATES)).toHaveLength(INVICTA_MODELS.length);
  });

  it('anchors: the default combination reproduces the previous flat rates exactly', () => {
    // Flat rates before this change (credit-policy): studio 2, browser 5.
    expect(invictaCreditRate('elevate', 'standard', 'studio')).toBe(2);
    expect(invictaCreditRate('elevate', 'standard', 'browser')).toBe(5);
  });

  it('stronger burns faster: rates are monotonic in intensity and browser > studio', () => {
    for (const model of INVICTA_MODELS) {
      for (const kind of ['studio', 'browser'] as const) {
        const light = invictaCreditRate(model.id, 'light', kind);
        const standard = invictaCreditRate(model.id, 'standard', kind);
        const deep = invictaCreditRate(model.id, 'deep', kind);
        expect(standard).toBeGreaterThanOrEqual(light);
        expect(deep).toBeGreaterThanOrEqual(standard);
        expect(deep).toBeGreaterThan(light);
      }
      for (const intensity of INVICTA_INTENSITIES) {
        expect(invictaCreditRate(model.id, intensity.id, 'browser')).toBeGreaterThan(
          invictaCreditRate(model.id, intensity.id, 'studio'),
        );
      }
    }
  });

  it('softer models burn slower: the light 8B profile is the cheapest combination', () => {
    const cheapest = Math.min(
      ...INVICTA_MODELS.flatMap((model) =>
        INVICTA_INTENSITIES.map((intensity) => invictaCreditRate(model.id, intensity.id, 'studio')),
      ),
    );
    expect(invictaCreditRate('cloudflare-llama-3-1-8b', 'light', 'studio')).toBe(cheapest);
    expect(invictaCreditRate('cloudflare-llama-3-1-8b', 'light', 'studio')).toBeLessThan(
      invictaCreditRate('elevate', 'standard', 'studio'),
    );
  });

  it('id guards reject unknown values', () => {
    expect(isInvictaModelId('elevate')).toBe(true);
    expect(isInvictaModelId('gpt-9000')).toBe(false);
    expect(isInvictaModelId(null)).toBe(false);
    expect(isInvictaIntensity('deep')).toBe(true);
    expect(isInvictaIntensity('extreme')).toBe(false);
  });
});

describe('rate-based metering through the job gate', () => {
  it('debits the selected (model, intensity) rate — different models debit differently', async () => {
    stubAccess(trialAccess());
    const cheap = makeFakeDb({}, 25);
    const cheapResult = await authorizeInvictaStudioJob(
      cheap.client,
      'user-a',
      'studio_job',
      invictaCreditRate('cloudflare-llama-3-1-8b', 'light', 'studio'),
    );
    expect(cheapResult).toMatchObject({ allowed: true, charged: 1 });
    expect(cheap.state.rpcCalls[0].args.p_cost).toBe(1);

    const deep = makeFakeDb({}, 25);
    const deepResult = await authorizeInvictaStudioJob(
      deep.client,
      'user-a',
      'studio_job',
      invictaCreditRate('elevate', 'deep', 'studio'),
    );
    expect(deepResult).toMatchObject({ allowed: true, charged: 6 });
    expect(deep.state.rpcCalls[0].args.p_cost).toBe(6);
  });

  it('a balance that covers a light job does not cover a deep job at the same wallet', async () => {
    stubAccess(trialAccess());
    const { client, state } = makeFakeDb({}, 3);
    const deepRate = invictaCreditRate('openai-gpt-4-1-mini', 'deep', 'studio');
    const denied = await authorizeInvictaStudioJob(client, 'user-a', 'studio_job', deepRate);
    expect(denied.allowed).toBe(false);
    expect(state.wallet).toBe(3);

    const lightRate = invictaCreditRate('openai-gpt-4-1-mini', 'light', 'studio');
    const allowed = await authorizeInvictaStudioJob(client, 'user-a', 'studio_job', lightRate);
    expect(allowed).toMatchObject({ allowed: true, charged: lightRate });
  });

  it('trial metering uses the chosen rate against the trial wallet', async () => {
    stubAccess(trialAccess());
    const { client, state } = makeFakeDb({}, 25);
    const browserDeep = invictaCreditRate('gemini-flash', 'deep', 'browser');
    const result = await authorizeInvictaStudioJob(client, 'user-a', 'browser_job', browserDeep);
    expect(result).toMatchObject({ allowed: true, charged: 15 });
    expect(state.wallet).toBe(25 - 15);
    expect(state.rpcCalls[0].args.p_operation).toBe('browser_job');
  });

  it('no credits → no job at any rate (lockdown unchanged)', async () => {
    stubAccess(trialAccess());
    const { client } = makeFakeDb({}, 0);
    const result = await authorizeInvictaStudioJob(
      client,
      'user-a',
      'studio_job',
      invictaCreditRate('cloudflare-llama-3-1-8b', 'light', 'studio'),
    );
    expect(result.allowed).toBe(false);
  });

  it('omitting the override keeps the flat policy cost (existing callers unchanged)', async () => {
    stubAccess(trialAccess());
    const { client, state } = makeFakeDb({}, 25);
    const result = await authorizeInvictaStudioJob(client, 'user-a', 'studio_job');
    expect(result).toMatchObject({ allowed: true, charged: 2 });
    expect(state.rpcCalls[0].args.p_cost).toBe(2);
  });
});

describe('preferences persistence and isolation', () => {
  const seedPrefs = (): Partial<FakeState['tables']> => ({
    invicta_customer_preferences: [
      {
        user_id: 'user-a',
        default_model: 'gemini-flash',
        default_intensity: 'deep',
        default_environment: 'python',
        favorite_models: ['gemini-flash', 'elevate'],
        workspace_environments: { 'acme/widgets': 'typescript-node' },
        created_at: '2026-12-24T00:00:00Z',
        updated_at: '2026-12-24T00:00:00Z',
      },
    ],
  });

  it('reads back a stored row, normalized', async () => {
    const { client } = makeFakeDb(seedPrefs());
    const prefs = await getInvictaPreferences(client, 'user-a');
    expect(prefs.defaultModel).toBe('gemini-flash');
    expect(prefs.defaultIntensity).toBe('deep');
    expect(prefs.defaultEnvironment).toBe('python');
    expect(prefs.favoriteModels).toEqual(['gemini-flash', 'elevate']);
    expect(prefs.workspaceEnvironments).toEqual({ 'acme/widgets': 'typescript-node' });
  });

  it('a customer with no row gets catalog defaults', async () => {
    const { client } = makeFakeDb(seedPrefs());
    const prefs = await getInvictaPreferences(client, 'user-b');
    expect(prefs.defaultModel).toBe('elevate');
    expect(prefs.defaultIntensity).toBe('standard');
    expect(prefs.defaultEnvironment).toBe('auto');
    expect(prefs.favoriteModels).toEqual([]);
  });

  it('upsert persists for the owner and never leaks to another customer', async () => {
    const { client, state } = makeFakeDb(seedPrefs());
    const saved = await upsertInvictaPreferences(client, 'user-b', {
      defaultModel: 'cloudflare-llama-3-1-8b',
      favoriteModels: ['cloudflare-llama-3-1-8b'],
    });
    expect(saved.defaultModel).toBe('cloudflare-llama-3-1-8b');

    const reread = await getInvictaPreferences(client, 'user-b');
    expect(reread.defaultModel).toBe('cloudflare-llama-3-1-8b');
    expect(reread.favoriteModels).toEqual(['cloudflare-llama-3-1-8b']);

    // User A's row is untouched by user B's write.
    const other = await getInvictaPreferences(client, 'user-a');
    expect(other.defaultModel).toBe('gemini-flash');
    expect(state.tables['invicta_customer_preferences']).toHaveLength(2);
  });

  it('stored values that are no longer in the catalog fall back to defaults', async () => {
    const { client } = makeFakeDb({
      invicta_customer_preferences: [
        {
          user_id: 'user-a',
          default_model: 'retired-model',
          default_intensity: 'extreme',
          default_environment: 'cobol',
          favorite_models: ['retired-model', 'elevate'],
          workspace_environments: { 'acme/x': 'cobol' },
        },
      ],
    });
    const prefs = await getInvictaPreferences(client, 'user-a');
    expect(prefs.defaultModel).toBe('elevate');
    expect(prefs.defaultIntensity).toBe('standard');
    expect(prefs.defaultEnvironment).toBe('auto');
    expect(prefs.favoriteModels).toEqual(['elevate']);
    expect(prefs.workspaceEnvironments).toEqual({});
  });

  it('patch validation rejects unknown values and accepts partial patches', () => {
    expect(() => validateInvictaPreferencesPatch({ defaultModel: 'nope' })).toThrow(/Unknown model/);
    expect(() => validateInvictaPreferencesPatch({ defaultIntensity: 'extreme' })).toThrow(/Unknown intensity/);
    expect(() => validateInvictaPreferencesPatch({ defaultEnvironment: 'cobol' })).toThrow(/Unknown environment/);
    expect(() => validateInvictaPreferencesPatch({ favoriteModels: ['elevate', 'nope'] })).toThrow(/Unknown model/);
    expect(() => validateInvictaPreferencesPatch({ workspaceEnvironments: { 'a/b': 'cobol' } })).toThrow(
      /Unknown environment/,
    );
    expect(validateInvictaPreferencesPatch({ defaultIntensity: 'light' })).toEqual({
      defaultIntensity: 'light',
    });
    expect(validateInvictaPreferencesPatch({})).toEqual({});
  });
});

describe('environment detection', () => {
  it('classifies repository root file names', () => {
    expect(detectInvictaEnvironment(['next.config.mjs', 'tsconfig.json', 'package.json'])).toBe(
      'typescript-nextjs',
    );
    expect(detectInvictaEnvironment(['next.config.js', 'package.json'])).toBe('javascript-node');
    expect(detectInvictaEnvironment(['tsconfig.json', 'package.json'])).toBe('typescript-node');
    expect(detectInvictaEnvironment(['package.json'])).toBe('javascript-node');
    expect(detectInvictaEnvironment(['pyproject.toml', 'app.py'])).toBe('python');
    expect(detectInvictaEnvironment(['requirements.txt'])).toBe('python');
    expect(detectInvictaEnvironment(['schema.sql'])).toBe('postgres-sql');
    expect(detectInvictaEnvironment(['supabase', 'README.md'])).toBe('postgres-sql');
    expect(detectInvictaEnvironment(['index.html', 'styles.css'])).toBe('static-site');
    expect(detectInvictaEnvironment(['README.md'])).toBe('auto');
    expect(detectInvictaEnvironment([])).toBe('auto');
  });

  it('environment ids validate against the catalog', () => {
    for (const env of INVICTA_ENVIRONMENTS) expect(isInvictaEnvironmentId(env.id)).toBe(true);
    expect(isInvictaEnvironmentId('cobol')).toBe(false);
  });
});

describe('parallel session capacity', () => {
  const planRow = (slug: string, parallel: number): Row => ({
    slug,
    name: slug,
    monthly_price: 60,
    active: true,
    limits: {
      app_slug: 'invicta',
      credits_monthly: 250,
      parallel_sessions: parallel,
      codebase_repos: 3,
      replay_retention_days: 365,
      live_apps: 3,
      pooled_credits: false,
    },
  });

  const runRow = (userId: string, status: string): Row => ({
    id: `${userId}-${status}-${Math.random()}`,
    user_id: userId,
    status,
  });

  it('counts only non-terminal runs of the owner', async () => {
    const { client } = makeFakeDb({
      studio_runs: [
        runRow('user-a', 'running'),
        runRow('user-a', 'planning'),
        runRow('user-a', 'completed'),
        runRow('user-a', 'failed'),
        runRow('user-b', 'running'),
      ],
    });
    expect(await countActiveInvictaSessions(client, 'user-a')).toBe(2);
    expect(await countActiveInvictaSessions(client, 'user-b')).toBe(1);
  });

  it('trial customers are limited to one session; plan limits come from the catalog', async () => {
    const { client } = makeFakeDb({
      subscription_plans: [planRow('invicta-pro', 3)],
      studio_runs: [runRow('user-a', 'running')],
    });
    expect(await getInvictaSessionLimit(client, trialAccess())).toBe(1);
    expect(
      await getInvictaSessionLimit(client, trialAccess({ status: 'active', plan: 'invicta-pro' })),
    ).toBe(3);
    expect(await getInvictaSessionLimit(client, trialAccess({ isAdmin: true }))).toBeNull();
  });

  it('capacity check refuses at the limit and allows below it', async () => {
    const { client } = makeFakeDb({
      subscription_plans: [planRow('invicta-pro', 2)],
      studio_runs: [runRow('user-a', 'running'), runRow('user-a', 'executing')],
    });
    const access = trialAccess({ status: 'active', plan: 'invicta-pro' });
    expect(await checkInvictaSessionCapacity(client, 'user-a', access)).toEqual({
      allowed: false,
      active: 2,
      limit: 2,
    });

    const below = makeFakeDb({
      subscription_plans: [planRow('invicta-pro', 2)],
      studio_runs: [runRow('user-a', 'running')],
    });
    expect(await checkInvictaSessionCapacity(below.client, 'user-a', access)).toEqual({
      allowed: true,
      active: 1,
      limit: 2,
    });
  });
});

describe('exact customer model/effort execution contract', () => {
  it('uses the catalog model exactly for each provider with no fallback', () => {
    expect(INVICTA_MODELS.map(m=>exactInvictaModelRoute(m.id))).toEqual([
      {provider:'elevate',model:'elevate-admin-runtime'},
      {provider:'cloudflare',model:'@cf/meta/llama-3.3-70b-instruct-fp8-fast'},
      {provider:'cloudflare',model:'@cf/meta/llama-3.1-8b-instruct-fp8-fast'},
      {provider:'gemini',model:'gemini-3.8-flash'},
      {provider:'openai',model:'gpt-4.1-mini'},
    ]);
    expect(exactInvictaModelRoute('unavailable' as never)).toBeNull();
  });
  it('enforces strictly increasing bounded context and completion budgets', () => {
    expect(INVICTA_CANDIDATE_BUDGETS).toEqual({
      light:{promptBytes:8192,completionTokens:512},
      standard:{promptBytes:24576,completionTokens:1536},
      deep:{promptBytes:60000,completionTokens:4096},
    });
  });
});
