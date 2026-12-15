import 'server-only';

import { randomUUID } from 'node:crypto';
import { parisExchangeKey as exchangeKey, parisExchangeRowId as exchangeRowId } from './conversation-storage-keys.mjs';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { buildParisMemoryScope, createParisMemory, type ParisMemoryScope } from '@/lib/ai/paris-engine.mjs';
import { storedOverlapCount } from './conversation-overlap';

export { storedOverlapCount } from './conversation-overlap';

/**
 * The unified engine scopes shared conversation memory to the tenant,
 * user and conversation. Legacy per-surface session IDs remain readable.
 */
export function buildUnifiedParisSessionId(input: {
  tenantId: string;
  userId: string;
  conversationId: string;
}): string {
  return buildParisMemoryScope(input).sessionId;
}

/**
 * Server-side conversation memory for the general PARIS portal chat
 * (apps/lms/app/api/ai-chat). Until now the dashboard chat carried its
 * history in the client only — the last 20 messages per request — and lost
 * everything on tab close. This module persists turns in the existing
 * `ai_conversation_memory` table (per-turn rows: user_id, session_id, role,
 * content, expires_at — the schema created by migration
 * 20260702000008_ai_conversation_memory.sql and already written by the admin
 * AI assistant route).
 *
 * Isolation contract: every read and write is scoped to the authenticated
 * user's id, resolved server-side from the session — never from a value the
 * client supplies. Production grants transcript access to the server only.
 * The route checks the request JWT, its MFA policy and current workspace
 * before supplying the server storage client and verified actor/session scope.
 * A session id alone grants nothing: another user's rows under the same
 * session id are never returned.
 */

export type ParisConversationSurface = 'learner' | 'portal';

export type ParisConversationTurn = {
  role: 'user' | 'assistant';
  content: string;
  surface?: string;
};

/** Matches the 7-day TTL the admin AI assistant already uses for this table. */
export const PARIS_CONVERSATION_MEMORY_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** How many stored turns a single chat request loads back as context. */
export const PARIS_CONVERSATION_HISTORY_LIMIT = 40;

/** Model context stays capped at the window the chat route has always used. */
export const PARIS_CONVERSATION_CONTEXT_LIMIT = 20;
export const PARIS_CONTEXT_CHARS_PER_TURN = 2000;

const CONVERSATION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;

export function isValidParisConversationId(value: unknown): value is string {
  return typeof value === 'string' && CONVERSATION_ID_PATTERN.test(value);
}

/**
 * Namespace portal-chat sessions so they can never collide with the admin AI
 * assistant's sessions in the same table, and so a conversation is bound to
 * the surface (learner vs portal) it was started on.
 */
export function buildParisConversationSessionId(
  surface: ParisConversationSurface,
  conversationId: string,
  subjectId?: string,
): string {
  return subjectId ? `paris:${surface}:${subjectId}:${conversationId}` : `paris:${surface}:${conversationId}`;
}

function normalizeTurns(turns: readonly ParisConversationTurn[]): ParisConversationTurn[] {
  return turns
    .filter((turn) => turn && typeof turn.content === 'string' && turn.content.trim().length > 0)
    .map((turn) => ({
      role: turn.role === 'user' ? ('user' as const) : ('assistant' as const),
      content: turn.content,
      ...(turn.surface ? { surface: turn.surface } : {}),
    }));
}

/**
 * Merge server-stored history with the history the client carried in, so the
 * model sees one continuous conversation even when the client only holds
 * part of it (fresh mount, trimmed window). Overlapping turns appear once.
 */
export function mergeParisConversationTurns(
  stored: readonly ParisConversationTurn[],
  incoming: readonly ParisConversationTurn[],
): ParisConversationTurn[] {
  const overlap = storedOverlapCount(stored, incoming);
  return [...stored, ...incoming.slice(overlap)];
}

/** The client-carried turns that are not yet in server storage. */
export function newParisConversationTurns(
  stored: readonly ParisConversationTurn[],
  incoming: readonly ParisConversationTurn[],
): ParisConversationTurn[] {
  return incoming.slice(storedOverlapCount(stored, incoming));
}

/**
 * Load the authenticated user's stored turns for one conversation, oldest
 * first, skipping expired rows. Read failures stay distinct from empty history.
 * Expiry is judged at `now`, the same injectable clock the write path takes,
 * so a write and its read-back can be evaluated at one instant; the default
 * is the wall clock, exactly as before.
 */
export async function loadParisConversationHistory(
  db: SupabaseClient,
  userId: string,
  sessionId: string | readonly string[],
  limit: number = PARIS_CONVERSATION_HISTORY_LIMIT,
  now: Date = new Date(),
): Promise<ParisConversationTurn[]> {
  const rows = await loadConversationRows(db, userId, sessionId, limit, false, now);
  return normalizeTurns(rows);
}

async function loadConversationRows(
  db: SupabaseClient, userId: string, sessionId: string | readonly string[],
  limit: number, includeSurface = false, now: Date = new Date(),
) {
  try {
    // Newest window, read back oldest-first: ordering ascending with a
    // limit would return the OLDEST turns and drop the recent conversation.
    // Each select() call site must receive a single string literal: the
    // PostgREST type-level parser cannot parse a union of column lists and
    // collapses the row type to ParserError. The legacy path stays free of
    // the paris_surface column so history loads keep working before the
    // surface migration lands.
    const ownerRows = includeSurface
      ? db.from('ai_conversation_memory').select('role,content,user_id,session_id,expires_at,paris_surface').eq('user_id', userId)
      : db.from('ai_conversation_memory').select('role,content,user_id,session_id,expires_at').eq('user_id', userId);
    const sessionRows = typeof sessionId === 'string'
      ? ownerRows.eq('session_id', sessionId)
      : ownerRows.in('session_id', [...sessionId]);
    const { data, error } = await sessionRows.gt('expires_at', now.toISOString())
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(Math.max(1, Math.min(limit, 100)));
    if (error) throw error;
    return (data ?? []).reverse()
      .filter(row => row.user_id === userId && Date.parse(row.expires_at) > now.getTime() &&
        (row.role === 'user' || row.role === 'assistant') &&
        (typeof sessionId === 'string' ? sessionId === row.session_id : sessionId.includes(row.session_id)))
      .map(row => ({
        userId: row.user_id, sessionId: row.session_id,
        role: row.role === 'user' ? 'user' as const : 'assistant' as const,
        content: row.content,
        ...(includeSurface && 'paris_surface' in row && typeof row.paris_surface === 'string' ? { surface: row.paris_surface } : {}),
      }));
  } catch (error) {
    // A database that has not received the memory-table migration yet
    // (isolated QA) has no history to restore; that must not block the
    // portal workspace or its documents panel.
    const code = (error as { code?: string } | null)?.code;
    if (code === 'PGRST205' || code === '42P01') return [];
    logger.warn('[paris-memory] Failed to load conversation history', error);
    throw error;
  }
}

// The database assigns one transaction timestamp to the entire batch. Adjacent
// UUIDs keep its two turns in order even when transactions share a timestamp.
export async function appendParisConversationTurns(
  db: SupabaseClient,
  userId: string,
  sessionId: string,
  turns: readonly ParisConversationTurn[],
  now: Date = new Date(),
  exchangeId: string = randomUUID(),
): Promise<boolean> {
  const key = exchangeKey(userId, sessionId, exchangeId);
  const rows = normalizeTurns(turns).map((turn, index) => ({
    id: exchangeRowId(key, index), user_id: userId, session_id: sessionId, role: turn.role, content: turn.content,
    ...(turn.surface ? { paris_surface: turn.surface } : {}),
    expires_at: new Date(now.getTime() + PARIS_CONVERSATION_MEMORY_TTL_MS).toISOString(),
  }));
  if (!rows.length) return true;
  try {
    const { error } = await db.from('ai_conversation_memory').insert(rows);
    if (error) throw error;
    return true;
  } catch (error) {
    logger.warn('[paris-memory] Failed to persist conversation turns', error);
    return false;
  }
}

/** A retry returns the committed reply, even if a second model result differs. */
export async function persistParisExchange(
  db: SupabaseClient,
  userId: string,
  sessionId: string,
  exchangeId: string,
  question: ParisConversationTurn,
  reply: string,
): Promise<{ status: 'saved'; reply: string } | { status: 'conflict' | 'unavailable' }> {
  if (question.role !== 'user' || !question.content.trim() || !reply.trim())
    return { status: 'conflict' };
  await appendParisConversationTurns(
    db,
    userId,
    sessionId,
    [question, { role: 'assistant', content: reply }],
    new Date(),
    exchangeId,
  );
  // An acknowledged insert alone cannot prove that both turns are readable.
  // Read once by exchange key on both the normal and duplicate-insert paths.

  const existing = await loadParisExchange(db, userId, sessionId, exchangeId);
  if (existing.status !== 'saved')
    return { status: existing.status === 'missing' ? 'unavailable' : existing.status };
  return existing.question === question.content
    ? { status: 'saved', reply: existing.reply }
    : { status: 'conflict' };
}

/** Read one committed pair. A missing pair says nothing about whether inference is still running. */
export async function loadParisExchange(
  db: SupabaseClient,
  userId: string,
  sessionId: string,
  exchangeId: string,
): Promise<
  | { status: 'saved'; question: string; reply: string }
  | { status: 'missing' }
  | { status: 'unavailable' }
  | { status: 'conflict' }
> {
  const key = exchangeKey(userId, sessionId, exchangeId);
  try {
    const { data, error } = await db
      .from('ai_conversation_memory')
      .select('id,role,content,user_id,session_id,expires_at')
      .eq('user_id', userId)
      .eq('session_id', sessionId)
      .gt('expires_at', new Date().toISOString())
      .in('id', [exchangeRowId(key, 0), exchangeRowId(key, 1)])
      .order('id');
    if (error) throw error;
    if (!data?.length) return { status: 'missing' };
    if (
      data.length !== 2 ||
      data.some((row, index) => row.id !== exchangeRowId(key, index) ||
        row.user_id !== userId || row.session_id !== sessionId ||
        !(Date.parse(row.expires_at) > Date.now())) ||
      data[0].role !== 'user' ||
      data[1].role !== 'assistant' ||
      typeof data[0].content !== 'string' ||
      !data[0].content.trim() ||
      typeof data[1].content !== 'string' ||
      !data[1].content.trim()
    )
      return { status: 'conflict' };
    return { status: 'saved', question: data[0].content, reply: data[1].content };
  } catch (error) {
    logger.warn('[paris-memory] Failed to verify saved exchange', error);
    return { status: 'unavailable' };
  }
}

/** Read back the owner and session stored on each row, and acknowledge only successful writes. */
export function parisMemoryFor(db: SupabaseClient) {
  return createParisMemory({
    load: (scope: ParisMemoryScope) => loadConversationRows(db, scope.userId, scope.sessionId, PARIS_CONVERSATION_HISTORY_LIMIT, true),
    async append(scope, turns) {
      if (!await appendParisConversationTurns(db, scope.userId, scope.sessionId, turns)) {
        throw new Error('PARIS_MEMORY_WRITE_UNAVAILABLE');
      }
    },
  });
}
