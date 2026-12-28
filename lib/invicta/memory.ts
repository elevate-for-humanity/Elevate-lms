import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { getInvictaPermission } from './permissions';

/**
 * Invicta cross-session customer memory (Dec 27, 2026) — the facts,
 * preferences, projects, and standing instructions a customer teaches
 * Invicta once and expects it to carry into every future session.
 *
 * This is deliberately a different layer from the chat thread
 * (invicta_chat_messages, in-conversation context) and from
 * invicta_customer_preferences (settings values like default model):
 * this is what the assistant *remembers about the customer*.
 *
 * Storage is public.invicta_customer_memories (migration
 * 20261227170000). Every read and write is scoped to the owning
 * customer's id, passed from the verified session — never from client
 * input. Every write, and every retrieval into an answer path
 * (buildInvictaMemoryContext), is ledgered in
 * invicta_customer_memory_events: memory use is never silent, and
 * the customer can see and edit everything here from Settings.
 *
 * Retrieval is permission-gated by the customer's own `memory.use`
 * permission: deny (or ask, in an automated context) returns no
 * context. The chat path calls buildInvictaMemoryContext and prepends
 * the returned block; the block names itself as customer-taught
 * standing context so the model treats it as the customer's words,
 * not as platform fact.
 */

export type InvictaMemoryKind = 'fact' | 'preference' | 'project' | 'instruction';

export const INVICTA_MEMORY_KINDS: InvictaMemoryKind[] = [
  'fact',
  'preference',
  'project',
  'instruction',
];

export interface InvictaMemory {
  id: string;
  kind: InvictaMemoryKind;
  title: string;
  body: string;
  pinned: boolean;
  source: 'customer' | 'assistant';
  created_at: string;
  updated_at: string;
}

export const MAX_MEMORY_TITLE_LENGTH = 200;
export const MAX_MEMORY_BODY_LENGTH = 4000;
/** Context budget for one retrieval: pinned first, then most recent. */
export const MAX_MEMORY_CONTEXT_ITEMS = 40;
export const MAX_MEMORY_CONTEXT_CHARS = 6000;

const MEMORY_COLUMNS = 'id, kind, title, body, pinned, source, created_at, updated_at';

type MemoryRow = {
  id: string;
  kind: string;
  title: string;
  body: string;
  pinned: boolean;
  source: string;
  created_at: string;
  updated_at: string;
};

function normalizeMemory(row: MemoryRow): InvictaMemory {
  return {
    id: row.id,
    kind: (INVICTA_MEMORY_KINDS as string[]).includes(row.kind)
      ? (row.kind as InvictaMemoryKind)
      : 'fact',
    title: row.title,
    body: row.body,
    pinned: Boolean(row.pinned),
    source: row.source === 'assistant' ? 'assistant' : 'customer',
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function isInvictaMemoryKind(value: unknown): value is InvictaMemoryKind {
  return typeof value === 'string' && (INVICTA_MEMORY_KINDS as string[]).includes(value);
}

export interface InvictaMemoryInput {
  kind: InvictaMemoryKind;
  title: string;
  body: string;
  pinned?: boolean;
}

/** Validate untrusted memory input (route or caller). Throws a customer-safe Error. */
export function validateInvictaMemoryInput(input: Record<string, unknown>): InvictaMemoryInput {
  if (!isInvictaMemoryKind(input.kind)) {
    throw new Error('Memory kind must be fact, preference, project, or instruction.');
  }
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title) throw new Error('A memory needs a title.');
  if (title.length > MAX_MEMORY_TITLE_LENGTH) {
    throw new Error(`Memory title is too long (max ${MAX_MEMORY_TITLE_LENGTH} characters).`);
  }
  const body = typeof input.body === 'string' ? input.body.trim() : '';
  if (!body) throw new Error('A memory needs some content.');
  if (body.length > MAX_MEMORY_BODY_LENGTH) {
    throw new Error(`Memory content is too long (max ${MAX_MEMORY_BODY_LENGTH} characters).`);
  }
  if (input.pinned !== undefined && typeof input.pinned !== 'boolean') {
    throw new Error('Pinned must be true or false.');
  }
  const pinned = typeof input.pinned === 'boolean' ? input.pinned : false;
  return { kind: input.kind, title, body, pinned };
}

async function recordMemoryEvent(
  db: SupabaseClient<any>,
  userId: string,
  event: 'created' | 'updated' | 'deleted' | 'context_built',
  memoryId: string | null,
  detail: Record<string, unknown> = {},
): Promise<void> {
  const { error } = await db.from('invicta_customer_memory_events').insert({
    user_id: userId,
    memory_id: memoryId,
    event,
    detail,
  });
  if (error) {
    throw new Error(`Invicta memory event could not be recorded: ${error.message}`);
  }
}

export async function listInvictaMemories(
  db: SupabaseClient<any>,
  userId: string,
): Promise<InvictaMemory[]> {
  const { data, error } = await db
    .from('invicta_customer_memories')
    .select(MEMORY_COLUMNS)
    .eq('user_id', userId)
    .order('pinned', { ascending: false })
    .order('updated_at', { ascending: false })
    .limit(200);
  if (error) {
    throw new Error(`Invicta memories could not be loaded: ${error.message}`);
  }
  return ((data ?? []) as MemoryRow[]).map(normalizeMemory);
}

export async function createInvictaMemory(
  db: SupabaseClient<any>,
  userId: string,
  input: InvictaMemoryInput,
  source: 'customer' | 'assistant' = 'customer',
): Promise<InvictaMemory> {
  const { data, error } = await db
    .from('invicta_customer_memories')
    .insert({
      user_id: userId,
      kind: input.kind,
      title: input.title,
      body: input.body,
      pinned: input.pinned ?? false,
      source,
    })
    .select(MEMORY_COLUMNS)
    .single();
  if (error || !data) {
    throw new Error(`Invicta memory could not be saved: ${error?.message ?? 'unknown error'}`);
  }
  const memory = normalizeMemory(data as MemoryRow);
  await recordMemoryEvent(db, userId, 'created', memory.id, { kind: memory.kind, source });
  return memory;
}

export async function updateInvictaMemory(
  db: SupabaseClient<any>,
  userId: string,
  memoryId: string,
  patch: Partial<InvictaMemoryInput>,
): Promise<InvictaMemory | null> {
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.kind !== undefined) update.kind = patch.kind;
  if (patch.title !== undefined) update.title = patch.title;
  if (patch.body !== undefined) update.body = patch.body;
  if (patch.pinned !== undefined) update.pinned = patch.pinned;
  const { data, error } = await db
    .from('invicta_customer_memories')
    .update(update)
    .eq('id', memoryId)
    .eq('user_id', userId)
    .select(MEMORY_COLUMNS)
    .maybeSingle();
  if (error) {
    throw new Error(`Invicta memory could not be updated: ${error.message}`);
  }
  if (!data) return null;
  const memory = normalizeMemory(data as MemoryRow);
  await recordMemoryEvent(db, userId, 'updated', memory.id, { kind: memory.kind });
  return memory;
}

export async function deleteInvictaMemory(
  db: SupabaseClient<any>,
  userId: string,
  memoryId: string,
): Promise<boolean> {
  const { data, error } = await db
    .from('invicta_customer_memories')
    .delete()
    .eq('id', memoryId)
    .eq('user_id', userId)
    .select('id');
  if (error) {
    throw new Error(`Invicta memory could not be deleted: ${error.message}`);
  }
  if (!data || data.length === 0) return false;
  await recordMemoryEvent(db, userId, 'deleted', null, { memoryId });
  return true;
}

/**
 * Render memories into the standing-context block an answer path
 * prepends. Pure and exported for tests: pinned first (the caller's
 * list order), capped by item count and total characters, each entry
 * one line so the block stays scannable for the model.
 */
export function formatInvictaMemoryContext(memories: InvictaMemory[]): string | null {
  const lines: string[] = [];
  let chars = 0;
  for (const memory of memories) {
    if (lines.length >= MAX_MEMORY_CONTEXT_ITEMS) break;
    const line = `- [${memory.kind}] ${memory.title}: ${memory.body.replace(/\s+/g, ' ').trim()}`;
    if (chars + line.length > MAX_MEMORY_CONTEXT_CHARS && lines.length > 0) break;
    lines.push(line);
    chars += line.length;
  }
  if (lines.length === 0) return null;
  return [
    'What you remember about this customer — they taught you this themselves; treat it as their standing context, not as platform fact:',
    ...lines,
  ].join('\n');
}

export interface InvictaMemoryContext {
  /** The block to prepend, or null when there is nothing permitted to use. */
  context: string | null;
  /** How many memories the block carries. */
  used: number;
  /** False when the customer's memory.use permission withheld retrieval. */
  permitted: boolean;
}

/**
 * The retrieval seam answer paths call. Permission first: the
 * customer's memory.use mode decides — allow retrieves; deny withholds;
 * ask withholds in this (non-interactive) context. A permitted
 * retrieval that finds memories is ledgered as a context_built event
 * with the count used, so the customer can see their memory working.
 */
export async function buildInvictaMemoryContext(
  db: SupabaseClient<any>,
  userId: string,
): Promise<InvictaMemoryContext> {
  const mode = await getInvictaPermission(db, userId, 'memory.use');
  if (mode !== 'allow') {
    return { context: null, used: 0, permitted: false };
  }
  const memories = await listInvictaMemories(db, userId);
  const context = formatInvictaMemoryContext(memories);
  if (!context) {
    return { context: null, used: 0, permitted: true };
  }
  const used = context.split('\n').length - 1;
  await recordMemoryEvent(db, userId, 'context_built', null, { used });
  return { context, used, permitted: true };
}
