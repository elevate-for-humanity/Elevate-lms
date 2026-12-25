// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  ensureInvictaWorkspace,
  getInvictaWorkspace,
  type CustomerConnectionsProvider,
  type CustomerCredential,
} from '@/lib/invicta/provisioning';

/**
 * Invicta auto-provisioning — behavior contract (Dec 24, 2026).
 *
 * Strict isolation: each customer gets their OWN GitHub repository and
 * THEIR OWN Supabase project, created through the accounts they
 * connected (lib/connections/). The orchestrator is exercised here with
 * an in-memory Supabase fake and a fake connections provider:
 *  - ensure is idempotent — a replay creates no second workspace, repo,
 *    project, or duplicate ledger events;
 *  - not connected -> workspace waits at 'pending_connection' with a
 *    skipped event per step (nothing is faked);
 *  - connected -> repo + project are created, recorded, status 'ready';
 *  - an external failure is recorded (failed event + last_error +
 *    status 'error') and NEVER throws into fulfillment.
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
      const row = {
        id: `${this.table}-${rows.length + 1}`,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        ...(this.payload as Row),
      };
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
  };
  return db;
}

const USER = 'user-1';

const GITHUB_CRED: CustomerCredential = {
  token: 'gh-token',
  externalAccountId: '4242',
  externalAccountLogin: 'customer-dev',
};
const SUPABASE_CRED: CustomerCredential = {
  token: 'sb-token',
  externalAccountId: 'org-9',
  externalAccountLogin: 'customer-org',
};

function makeConnections(
  overrides: Partial<CustomerConnectionsProvider> = {},
): CustomerConnectionsProvider & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async getCredential(_userId, provider) {
      calls.push(`getCredential:${provider}`);
      return provider === 'github' ? GITHUB_CRED : SUPABASE_CRED;
    },
    async createGitHubRepository(_credential, repoName) {
      calls.push(`createGitHubRepository:${repoName}`);
      return {
        fullName: `customer-dev/${repoName}`,
        url: `https://github.com/customer-dev/${repoName}`,
      };
    },
    async createSupabaseProject(_credential, projectName) {
      calls.push(`createSupabaseProject:${projectName}`);
      return { ref: 'abcdefghijklmnopqrst', name: projectName };
    },
    ...overrides,
  };
}

const eventsOf = (db: any, step?: string) =>
  (db.store.get('invicta_provisioning_events') ?? []).filter(
    (e: Row) => !step || e.step === step,
  );

describe('ensureInvictaWorkspace — connected path', () => {
  it('creates the repo + project in the customer accounts and reaches ready', async () => {
    const db = makeFakeDb();
    const connections = makeConnections();
    const workspace = await ensureInvictaWorkspace(db, USER, 'subscription', { connections });

    expect(workspace).toMatchObject({
      user_id: USER,
      status: 'ready',
      github_connected: true,
      github_repo_full_name: 'customer-dev/invicta-workspace',
      github_repo_url: 'https://github.com/customer-dev/invicta-workspace',
      supabase_connected: true,
      supabase_project_ref: 'abcdefghijklmnopqrst',
      supabase_project_name: 'invicta-workspace',
      last_error: null,
    });
    expect(connections.calls).toContain('createGitHubRepository:invicta-workspace');
    expect(connections.calls).toContain('createSupabaseProject:invicta-workspace');
    expect(eventsOf(db, 'workspace')[0]).toMatchObject({ status: 'succeeded' });
    expect(eventsOf(db, 'github_repository')[0]).toMatchObject({ status: 'succeeded' });
    expect(eventsOf(db, 'supabase_project')[0]).toMatchObject({ status: 'succeeded' });
  });

  it('is idempotent — a second ensure creates nothing new', async () => {
    const db = makeFakeDb();
    const connections = makeConnections();
    await ensureInvictaWorkspace(db, USER, 'subscription', { connections });
    const eventCount = eventsOf(db).length;

    const again = await ensureInvictaWorkspace(db, USER, 'subscription', { connections });
    expect(again?.status).toBe('ready');
    expect(db.store.get('invicta_customer_workspaces')).toHaveLength(1);
    expect(
      connections.calls.filter((c) => c.startsWith('createGitHubRepository')),
    ).toHaveLength(1);
    expect(
      connections.calls.filter((c) => c.startsWith('createSupabaseProject')),
    ).toHaveLength(1);
    // The replay records only the already-provisioned skips, once each.
    const replayEvents = eventsOf(db).slice(eventCount);
    expect(replayEvents).toHaveLength(2);
    expect(replayEvents.every((e: Row) => e.status === 'skipped')).toBe(true);

    // A third ensure adds no rows at all.
    await ensureInvictaWorkspace(db, USER, 'trial', { connections });
    expect(db.store.get('invicta_customer_workspaces')).toHaveLength(1);
    expect(eventsOf(db)).toHaveLength(eventCount + 2);
  });
});

describe('ensureInvictaWorkspace — not connected', () => {
  it('waits at pending_connection with a skipped event per step and creates nothing', async () => {
    const db = makeFakeDb();
    const connections = makeConnections({
      async getCredential() {
        return null;
      },
    });
    const workspace = await ensureInvictaWorkspace(db, USER, 'trial', { connections });

    expect(workspace).toMatchObject({
      status: 'pending_connection',
      github_connected: false,
      github_repo_full_name: null,
      supabase_connected: false,
      supabase_project_ref: null,
    });
    expect(eventsOf(db, 'github_repository')[0]).toMatchObject({
      status: 'skipped',
      detail: { reason: 'github_not_connected', trigger: 'trial' },
    });
    expect(eventsOf(db, 'supabase_project')[0]).toMatchObject({
      status: 'skipped',
      detail: { reason: 'supabase_not_connected', trigger: 'trial' },
    });
  });

  it('advances only the connected half — GitHub connected, Supabase not', async () => {
    const db = makeFakeDb();
    const connections = makeConnections({
      async getCredential(_userId, provider) {
        return provider === 'github' ? GITHUB_CRED : null;
      },
    });
    const workspace = await ensureInvictaWorkspace(db, USER, 'subscription', { connections });
    expect(workspace).toMatchObject({
      status: 'pending_connection',
      github_connected: true,
      github_repo_full_name: 'customer-dev/invicta-workspace',
      supabase_connected: false,
      supabase_project_ref: null,
    });
  });
});

describe('ensureInvictaWorkspace — failure path', () => {
  it('records the failure, sets status error, and never throws', async () => {
    const db = makeFakeDb();
    const connections = makeConnections({
      async createGitHubRepository() {
        throw new Error('GitHub repository creation failed (HTTP 403).');
      },
    });
    const workspace = await ensureInvictaWorkspace(db, USER, 'subscription', { connections });

    expect(workspace).toMatchObject({
      status: 'error',
      github_connected: true,
      github_repo_full_name: null,
      // The other step still advanced — one provider's outage does not
      // block the customer's other resource.
      supabase_project_ref: 'abcdefghijklmnopqrst',
    });
    expect(workspace?.last_error).toContain('HTTP 403');
    expect(eventsOf(db, 'github_repository')[0]).toMatchObject({ status: 'failed' });
    expect(eventsOf(db, 'supabase_project')[0]).toMatchObject({ status: 'succeeded' });
  });

  it('a credential-store failure is recorded, not thrown into fulfillment', async () => {
    const db = makeFakeDb();
    const connections = makeConnections({
      async getCredential() {
        throw new Error('vault unavailable');
      },
    });
    const workspace = await ensureInvictaWorkspace(db, USER, 'subscription', { connections });
    expect(workspace?.status).toBe('error');
    expect(eventsOf(db).filter((e: Row) => e.status === 'failed')).toHaveLength(2);
  });
});

describe('getInvictaWorkspace', () => {
  it('returns the workspace row, or null when none exists', async () => {
    const db = makeFakeDb();
    expect(await getInvictaWorkspace(db, USER)).toBeNull();
    await ensureInvictaWorkspace(db, USER, 'trial', { connections: makeConnections() });
    const workspace = await getInvictaWorkspace(db, USER);
    expect(workspace?.user_id).toBe(USER);
    expect(workspace?.status).toBe('ready');
  });
});

describe('migration — workspace + ledger schema', () => {
  const migration = read(
    'supabase/migrations/20261224230000_invicta_customer_workspaces.sql',
  );

  it('creates both tables with the contracted columns', () => {
    expect(migration).toContain('create table if not exists public.invicta_customer_workspaces');
    expect(migration).toContain('create table if not exists public.invicta_provisioning_events');
    for (const column of [
      'user_id uuid not null unique',
      'github_connected boolean',
      'github_repo_full_name text',
      'github_repo_url text',
      'supabase_connected boolean',
      'supabase_project_ref text',
      'supabase_project_name text',
      'last_error text',
    ]) {
      expect(migration).toContain(column);
    }
    for (const column of ['step text', 'detail jsonb', 'idempotency_key text unique']) {
      expect(migration).toContain(column);
    }
    expect(migration).toContain("'pending_connection', 'provisioning', 'ready', 'error'");
    expect(migration).toContain("'started', 'succeeded', 'failed', 'skipped'");
  });

  it('enables RLS with owner-select and service-role policies on both tables', () => {
    expect(migration).toContain(
      'alter table public.invicta_customer_workspaces enable row level security',
    );
    expect(migration).toContain(
      'alter table public.invicta_provisioning_events enable row level security',
    );
    expect(migration).toContain('invicta_customer_workspaces_select_own');
    expect(migration).toContain('invicta_provisioning_events_select_own');
    expect(migration).toContain('invicta_customer_workspaces_service_role');
    expect(migration).toContain('invicta_provisioning_events_service_role');
  });
});

describe('wiring — fulfillment and trial advance provisioning', () => {
  it('activateInvictaSubscription ensures the workspace after activation', () => {
    const fulfillment = read('lib/invicta/fulfillment.ts');
    expect(fulfillment).toContain('ensureInvictaWorkspace');
    expect(fulfillment).toContain("ensureInvictaWorkspace(db, input.userId, 'subscription')");
  });

  it('the shared trial starter ensures the workspace on the Invicta branch', () => {
    const trial = read('lib/trial/start-app-trial.ts');
    expect(trial).toContain("ensureInvictaWorkspace(db, userId, 'trial')");
  });
});
