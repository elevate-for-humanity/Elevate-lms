/**
 * Shared fakes for the connected-account suites: an in-memory
 * user_external_connections table behind the fluent Supabase chain the
 * registry uses, and an in-memory vault behind ConnectionSecretStore.
 * Test-only — never imported by production code.
 */

export interface FakeDbRow {
  id: string;
  user_id: string;
  tenant_id: string | null;
  provider: string;
  external_account_id: string;
  external_account_login: string | null;
  external_account_name: string | null;
  scopes: string[];
  status: string;
  secret_key: string;
  refresh_secret_key: string | null;
  token_expires_at: string | null;
  metadata: Record<string, unknown>;
  connected_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
  updated_at: string;
}

export function createFakeDb(initialRows: FakeDbRow[] = [], options: { failInsert?: boolean } = {}) {
  const rows: FakeDbRow[] = [...initialRows];
  const inserts: FakeDbRow[] = [];

  function query() {
    const filters: Array<[string, unknown]> = [];
    let op: { type: 'select' | 'insert' | 'update'; row?: any; patch?: any } = { type: 'select' };
    let orderSpec: { column: string; ascending: boolean } | null = null;

    const matches = (row: FakeDbRow) =>
      filters.every(([column, value]) => (row as unknown as Record<string, unknown>)[column] === value);
    const sorted = (list: FakeDbRow[]) => {
      if (!orderSpec) return list;
      const { column, ascending } = orderSpec;
      return [...list].sort((a, b) => {
        const av = String((a as unknown as Record<string, unknown>)[column] ?? '');
        const bv = String((b as unknown as Record<string, unknown>)[column] ?? '');
        return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
      });
    };

    const q: any = {
      select: () => q,
      insert: (row: any) => {
        op = { type: 'insert', row };
        return q;
      },
      update: (patch: any) => {
        op = { type: 'update', patch };
        return q;
      },
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return q;
      },
      order: (column: string, opts?: { ascending?: boolean }) => {
        orderSpec = { column, ascending: opts?.ascending !== false };
        return q;
      },
      limit: () => q,
      maybeSingle: async () => {
        const found = sorted(rows.filter(matches));
        return { data: found[0] ?? null, error: null };
      },
      single: async () => {
        if (op.type === 'insert') {
          if (options.failInsert) return { data: null, error: { message: 'insert failed' } };
          rows.push(op.row);
          inserts.push(op.row);
          return { data: op.row, error: null };
        }
        return { data: null, error: { message: 'unexpected single()' } };
      },
      then: (resolve: (value: { data: unknown; error: unknown }) => void) => {
        if (op.type === 'update') {
          for (const row of rows) if (matches(row)) Object.assign(row, op.patch);
          resolve({ data: null, error: null });
          return;
        }
        resolve({ data: sorted(rows.filter(matches)), error: null });
      },
    };
    return q;
  }

  return { db: { from: (_table: string) => query() }, rows, inserts };
}

export function createFakeSecrets() {
  const store = new Map<string, string>();
  const removed: string[] = [];
  return {
    store,
    removed,
    secrets: {
      put: async (key: string, value: string) => {
        store.set(key, value);
      },
      get: async (key: string) => store.get(key),
      remove: async (key: string) => {
        removed.push(key);
        store.delete(key);
      },
    },
  };
}

let rowCounter = 0;
export function fakeConnectionRow(overrides: Partial<FakeDbRow> = {}): FakeDbRow {
  rowCounter += 1;
  const stamp = '2026-12-23T20:00:00.000Z';
  return {
    id: `00000000-0000-4000-8000-${String(rowCounter).padStart(12, '0')}`,
    user_id: 'user-1',
    tenant_id: null,
    provider: 'github',
    external_account_id: '424242',
    external_account_login: 'octocat',
    external_account_name: 'The Octocat',
    scopes: ['repo', 'read:user'],
    status: 'connected',
    secret_key: 'CONN_GITHUB_00000000000040008000000000000001',
    refresh_secret_key: null,
    token_expires_at: null,
    metadata: {},
    connected_at: stamp,
    last_used_at: null,
    revoked_at: null,
    created_at: stamp,
    updated_at: stamp,
    ...overrides,
  };
}
