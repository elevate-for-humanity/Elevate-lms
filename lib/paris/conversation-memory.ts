import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';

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
 * client supplies. The table's RLS policies (auth.uid() = user_id) enforce
 * the same boundary at the database layer when the session client is used.
 * A session id alone grants nothing: another user's rows under the same
 * session id are never returned.
 */

export type ParisConversationSurface = 'learner' | 'portal';

export type ParisConversationTurn = {
  role: 'user' | 'assistant';
  content: string;
};

/** Matches the 7-day TTL the admin AI assistant already uses for this table. */
export const PARIS_CONVERSATION_MEMORY_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** How many stored turns a single chat request loads back as context. */
export const PARIS_CONVERSATION_HISTORY_LIMIT = 40;

/** Model context stays capped at the window the chat route has always used. */
export const PARIS_CONVERSATION_CONTEXT_LIMIT = 20;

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
): string {
  return `paris:${surface}:${conversationId}`;
}

function normalizeTurns(turns: readonly ParisConversationTurn[]): ParisConversationTurn[] {
  return turns
    .filter((turn) => turn && typeof turn.content === 'string' && turn.content.trim().length > 0)
    .map((turn) => ({
      role: turn.role === 'user' ? ('user' as const) : ('assistant' as const),
      content: turn.content.slice(0, 2000),
    }));
}

function turnsEqual(a: ParisConversationTurn, b: ParisConversationTurn): boolean {
  return a.role === b.role && a.content === b.content;
}

/**
 * The largest overlap where the tail of `stored` equals the head of
 * `incoming` — i.e. the part of the client-carried history the server
 * already has. Returns how many leading incoming turns are already stored.
 */
export function storedOverlapCount(
  stored: readonly ParisConversationTurn[],
  incoming: readonly ParisConversationTurn[],
): number {
  const max = Math.min(stored.length, incoming.length);
  for (let k = max; k > 0; k--) {
    let matches = true;
    for (let i = 0; i < k; i++) {
      if (!turnsEqual(stored[stored.length - k + i], incoming[i])) {
        matches = false;
        break;
      }
    }
    if (matches) return k;
  }
  return 0;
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
 * first, skipping expired rows. Returns [] on any failure — memory must
 * never break the chat.
 */
export async function loadParisConversationHistory(
  db: SupabaseClient,
  userId: string,
  sessionId: string,
  limit: number = PARIS_CONVERSATION_HISTORY_LIMIT,
): Promise<ParisConversationTurn[]> {
  try {
    // Newest window, read back oldest-first: ordering ascending with a
    // limit would return the OLDEST turns and drop the recent conversation.
    const { data, error } = await db
      .from('ai_conversation_memory')
      .select('role, content')
      .eq('user_id', userId)
      .eq('session_id', sessionId)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(Math.max(1, Math.min(limit, 100)));
    if (error) throw error;
    return normalizeTurns(((data ?? []) as ParisConversationTurn[]).reverse());
  } catch (error) {
    logger.warn('[paris-memory] Failed to load conversation history', error);
    return [];
  }
}

/**
 * Persist turns for the authenticated user. The locally generated greeting
 * is client chrome, not conversation: callers pass only turns from the
 * first user message onward. Non-fatal by design (same contract as the
 * admin AI assistant's writer): returns false instead of throwing so a
 * memory outage never fails a chat reply.
 */
export async function appendParisConversationTurns(
  db: SupabaseClient,
  userId: string,
  sessionId: string,
  turns: readonly ParisConversationTurn[],
  now: Date = new Date(),
): Promise<boolean> {
  const rows = normalizeTurns(turns).map((turn) => ({
    user_id: userId,
    session_id: sessionId,
    role: turn.role,
    content: turn.content,
    expires_at: new Date(now.getTime() + PARIS_CONVERSATION_MEMORY_TTL_MS).toISOString(),
  }));
  if (rows.length === 0) return true;
  try {
    // Insert one row per statement, in order — the same pattern the admin
    // AI assistant's writer uses. A single multi-row insert gives every row
    // the same transaction timestamp, which would leave the turn order
    // within a user/assistant pair to chance on read-back.
    for (const row of rows) {
      const { error } = await db.from('ai_conversation_memory').insert(row);
      if (error) throw error;
    }
    return true;
  } catch (error) {
    logger.warn('[paris-memory] Failed to persist conversation turns', error);
    return false;
  }
}
