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
 *  - Entries use a tuple of tenant, user and key so each part has a distinct boundary.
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
import type { SupabaseClient } from '@supabase/supabase-js';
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
  return JSON.stringify([s.tenantId, s.userId, normalizeKey(key)]);
}

function normalizeKey(key: string): string {
  if (typeof key !== 'string' || !key.trim()) throw new MemoryScopeError('Shared memory key must be non-empty.');
  return key.trim();
}

export interface SharedMemoryStore {
  write(scope: MemoryScope, key: string, value: unknown, writtenBy: AIAgent): Promise<MemoryEntry>;
  read(scope: MemoryScope, key: string): Promise<MemoryEntry | null>;
  list(scope: MemoryScope): Promise<MemoryEntry[]>;
  forget(scope: MemoryScope, key: string): Promise<boolean>;
}

/** Each in-memory entry belongs to a single tenant, user and key. */
export class InMemorySharedMemory implements SharedMemoryStore {
  private entries = new Map<string, MemoryEntry>();

  async write(scope: MemoryScope, key: string, value: unknown, writtenBy: AIAgent): Promise<MemoryEntry> {
    const s = assertScope(scope);
    const entry: MemoryEntry = { key: normalizeKey(key), value, writtenBy, scope: s, updatedAt: Date.now() };
    this.entries.set(scopeKey(s, key), structuredClone(entry));
    return entry;
  }

  async read(scope: MemoryScope, key: string): Promise<MemoryEntry | null> {
    return structuredClone(this.entries.get(scopeKey(scope, key)) ?? null);
  }

  async list(scope: MemoryScope): Promise<MemoryEntry[]> {
    const s = assertScope(scope);
    return [...this.entries.values()]
      .filter(({ scope }) => scope.tenantId === s.tenantId && scope.userId === s.userId)
      .map(entry => structuredClone(entry));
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
export type SharedMemoryTableClient = Pick<SupabaseClient, 'from'>;

function memoryEntry(row: Record<string, unknown>, scope: MemoryScope): MemoryEntry {
  if (row.tenant_id !== scope.tenantId || row.user_id !== scope.userId) {
    throw new MemoryScopeError('Memory row belongs to a different owner.');
  }
  return {
    key: String(row.memory_key), value: row.value,
    writtenBy: row.written_by as AIAgent, scope: { ...scope },
    updatedAt: Date.parse(String(row.updated_at)),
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
      tenant_id: s.tenantId, user_id: s.userId, memory_key: normalizeKey(key),
      value, written_by: writtenBy, updated_at: new Date().toISOString(),
    };
    const { error } = await this.client.from(this.table).upsert(row, { onConflict: 'tenant_id,user_id,memory_key' });
    if (error) throw new Error(`Shared memory write failed: ${String(error)}`);
    return { key: normalizeKey(key), value, writtenBy, scope: s, updatedAt: Date.now() };
  }

  async read(scope: MemoryScope, key: string): Promise<MemoryEntry | null> {
    const s = assertScope(scope);
    // Both tenant_id AND user_id filters are mandatory — never drop one.
    const { data, error } = await this.client.from(this.table).select('*')
      .eq('tenant_id', s.tenantId).eq('user_id', s.userId).eq('memory_key', normalizeKey(key));
    if (error) throw new Error(`Shared memory read failed: ${String(error)}`);
    return data?.length ? memoryEntry(data[0], s) : null;
  }

  async list(scope: MemoryScope): Promise<MemoryEntry[]> {
    const s = assertScope(scope);
    const { data, error } = await this.client.from(this.table).select('*')
      .eq('tenant_id', s.tenantId).eq('user_id', s.userId);
    if (error) throw new Error(`Shared memory list failed: ${error.message}`);
    return (data ?? []).map(row => memoryEntry(row, s));
  }

  async forget(scope: MemoryScope, key: string): Promise<boolean> {
    const s = assertScope(scope);
    const { count, error } = await this.client.from(this.table).delete({ count: 'exact' })
      .eq('tenant_id', s.tenantId).eq('user_id', s.userId).eq('memory_key', normalizeKey(key));
    if (error) throw new Error(`Shared memory deletion failed: ${error.message}`);
    return (count ?? 0) > 0;
  }
}
