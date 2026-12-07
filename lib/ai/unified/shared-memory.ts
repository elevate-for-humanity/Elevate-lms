/**
 * Unified shared memory (Item 5 / ledger Line 6).
 *
 * ONE store for Paris/Ellie/Lizzy/Zora. A fact written through one
 * agent's path is readable through any other agent's path, because the
 * store key is the SCOPE, never the agent. The agent is recorded only as
 * provenance (`writtenBy`).
 *
 * Isolation (cautionary example: the Dec 7 holder-context leak, where a
 * caller's context bled into another holder's view):
 *  - Every read/write REQUIRES an explicit scope { tenantId, userId }.
 *  - There is NO default scope, NO global bucket, and NO fallback to any
 *    ambient/holder context. A missing/blank tenantId or userId throws.
 *  - Entries are keyed `${tenantId}::${userId}::${key}`; a read can only
 *    ever resolve inside its own scope prefix.
 *
 * Persistence seam: `SharedMemoryStore` is the interface. The in-memory
 * implementation is the test/reference implementation. The Supabase
 * adapter below is written against a minimal client interface so the
 * real client (and the one canonical table chosen at merge time, when
 * Items 1-4 land) plugs in without changing callers. It is NOT wired to
 * a live table in this branch — no migration is added here, because the
 * canonical shared-memory table is Item 1's seam and inventing a second
 * one would recreate the fragmentation this item removes.
 */
import { AIAgent } from '../types';

export interface MemoryScope {
  tenantId: string;
  userId: string;
}

export interface MemoryEntry {
  key: string;
  value: unknown;
  writtenBy: AIAgent;
  scope: MemoryScope;
  updatedAt: number;
}

export class MemoryScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MemoryScopeError';
  }
}

export function assertScope(scope: MemoryScope): MemoryScope {
  if (!scope || typeof scope.tenantId !== 'string' || scope.tenantId.trim() === '') {
    throw new MemoryScopeError('Shared memory requires an explicit non-empty tenantId — no default/global scope exists.');
  }
  if (typeof scope.userId !== 'string' || scope.userId.trim() === '') {
    throw new MemoryScopeError('Shared memory requires an explicit non-empty userId — no ambient/holder context fallback exists.');
  }
  return { tenantId: scope.tenantId.trim(), userId: scope.userId.trim() };
}

export function scopeKey(scope: MemoryScope, key: string): string {
  const s = assertScope(scope);
  if (!key || key.trim() === '') throw new MemoryScopeError('Shared memory key must be non-empty.');
  return `${s.tenantId}::${s.userId}::${key.trim()}`;
}

export interface SharedMemoryStore {
  write(scope: MemoryScope, key: string, value: unknown, writtenBy: AIAgent): Promise<MemoryEntry>;
  read(scope: MemoryScope, key: string): Promise<MemoryEntry | null>;
  list(scope: MemoryScope): Promise<MemoryEntry[]>;
  forget(scope: MemoryScope, key: string): Promise<boolean>;
}

/** Reference implementation: one Map, scope-prefixed keys, agent-agnostic reads. */
export class InMemorySharedMemory implements SharedMemoryStore {
  private entries = new Map<string, MemoryEntry>();

  async write(scope: MemoryScope, key: string, value: unknown, writtenBy: AIAgent): Promise<MemoryEntry> {
    const s = assertScope(scope);
    const entry: MemoryEntry = { key: key.trim(), value, writtenBy, scope: s, updatedAt: Date.now() };
    this.entries.set(scopeKey(s, key), entry);
    return entry;
  }

  async read(scope: MemoryScope, key: string): Promise<MemoryEntry | null> {
    return this.entries.get(scopeKey(scope, key)) ?? null;
  }

  async list(scope: MemoryScope): Promise<MemoryEntry[]> {
    const s = assertScope(scope);
    const prefix = `${s.tenantId}::${s.userId}::`;
    return [...this.entries.entries()]
      .filter(([k]) => k.startsWith(prefix))
      .map(([, v]) => v);
  }

  async forget(scope: MemoryScope, key: string): Promise<boolean> {
    return this.entries.delete(scopeKey(scope, key));
  }
}

/**
 * SEAM — Supabase adapter (Items 1-4 merge time).
 * Expects a client exposing the PostgREST-style chain used across the
 * repo. Table name is injected, not hard-coded, so Item 1's canonical
 * shared-memory table is supplied by the wiring code. Rows MUST carry
 * tenant_id + user_id and every query filters on BOTH — that filter is
 * the isolation boundary, mirroring scopeKey() above.
 */
export interface SharedMemoryTableClient {
  // Minimal PostgREST-style surface; the real Supabase client satisfies it.
  from(table: string): {
    upsert(row: Record<string, unknown>, opts: { onConflict: string }): Promise<{ error: unknown }>;
    select(cols: string): {
      eq(col: string, val: string): {
        eq(col: string, val: string): {
          eq(col: string, val: string): Promise<{ data: Record<string, unknown>[] | null; error: unknown }>;
        };
      };
    };
  };
}

export class SupabaseSharedMemory implements SharedMemoryStore {
  constructor(
    private client: SharedMemoryTableClient,
    private table: string,
  ) {}

  async write(scope: MemoryScope, key: string, value: unknown, writtenBy: AIAgent): Promise<MemoryEntry> {
    const s = assertScope(scope);
    const row = {
      tenant_id: s.tenantId, user_id: s.userId, memory_key: key.trim(),
      value, written_by: writtenBy, updated_at: new Date().toISOString(),
    };
    const { error } = await this.client.from(this.table).upsert(row, { onConflict: 'tenant_id,user_id,memory_key' });
    if (error) throw new Error(`Shared memory write failed: ${String(error)}`);
    return { key: key.trim(), value, writtenBy, scope: s, updatedAt: Date.now() };
  }

  async read(scope: MemoryScope, key: string): Promise<MemoryEntry | null> {
    const s = assertScope(scope);
    // Both tenant_id AND user_id filters are mandatory — never drop one.
    const { data, error } = await this.client.from(this.table).select('*')
      .eq('tenant_id', s.tenantId).eq('user_id', s.userId).eq('memory_key', key.trim());
    if (error) throw new Error(`Shared memory read failed: ${String(error)}`);
    const row = data?.[0];
    if (!row) return null;
    return {
      key: String(row.memory_key), value: row.value,
      writtenBy: row.written_by as AIAgent, scope: s,
      updatedAt: Date.parse(String(row.updated_at)) || Date.now(),
    };
  }

  async list(): Promise<MemoryEntry[]> {
    throw new Error('SupabaseSharedMemory.list is a merge-time seam: implement with tenant_id+user_id filters before use.');
  }

  async forget(): Promise<boolean> {
    throw new Error('SupabaseSharedMemory.forget is a merge-time seam: implement with tenant_id+user_id filters before use.');
  }
}
