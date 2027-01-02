import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * The named emergency stop (Dec 29, 2026; Kojiro G5/K18, adopted).
 *
 * State lives in public.execution_controls (migration
 * 20261229220000): one row per scope — 'global', 'invicta',
 * 'paris'. A scope is stopped when its own row OR the global row
 * is stopped. The owner engages and releases stops from the Admin
 * surface (/api/admin/execution-stop, panel on the Invicta
 * oversight page); execution paths only ever READ the table.
 *
 * Semantics — a stop is a pause, never a failure:
 *  - Admission refuses BEFORE any credit moves, with the named
 *    reason 'execution_stopped'; nothing is charged.
 *  - The drain starts no new step while stopped; a step already
 *    executing finishes its current bounded operation.
 *  - Queued work stays queued and resumes on the next pass after
 *    release. The stop itself settles, fails, and refunds nothing.
 *
 * Fail-closed on an unreadable control: an execution path that
 * cannot read the stop state does not wave work through (the same
 * posture the Invicta job gate takes when the credit service is
 * unavailable — no work starts on an unverified gate).
 */

export type ExecutionStopScope = 'invicta' | 'paris';

export interface ExecutionStopState {
  stopped: boolean;
  /** The scope whose row is engaged ('global' wins), when stopped. */
  scope: string | null;
  /** The operator's note recorded on the engaged row, when any. */
  reason: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
  /** The control could not be read; execution paths treat this as stopped. */
  readFailed: boolean;
}

type ControlRow = {
  scope: string;
  stopped: boolean;
  reason: string | null;
  updated_by: string | null;
  updated_at: string;
};

export async function readExecutionStop(
  db: SupabaseClient<any>,
  scope: ExecutionStopScope,
): Promise<ExecutionStopState> {
  const { data, error } = await db
    .from('execution_controls')
    .select('scope, stopped, reason, updated_by, updated_at')
    .in('scope', ['global', scope]);
  if (error || !data) {
    return {
      stopped: true,
      scope: null,
      reason: null,
      updatedBy: null,
      updatedAt: null,
      readFailed: true,
    };
  }
  const rows = data as ControlRow[];
  const engaged =
    rows.find((row) => row.scope === 'global' && row.stopped) ??
    rows.find((row) => row.scope === scope && row.stopped);
  if (!engaged) {
    return {
      stopped: false,
      scope: null,
      reason: null,
      updatedBy: null,
      updatedAt: null,
      readFailed: false,
    };
  }
  return {
    stopped: true,
    scope: engaged.scope,
    reason: engaged.reason,
    updatedBy: engaged.updated_by,
    updatedAt: engaged.updated_at,
    readFailed: false,
  };
}

/**
 * Engage or release a stop. Admin-surface use only (the caller
 * authenticates); updated_by is the acting admin's identity.
 */
export async function setExecutionStop(
  db: SupabaseClient<any>,
  input: { scope: 'global' | ExecutionStopScope; stopped: boolean; reason?: string | null; updatedBy: string },
): Promise<{ ok: boolean; error?: string }> {
  const { error } = await db
    .from('execution_controls')
    .update({
      stopped: input.stopped,
      reason: input.stopped ? (input.reason?.trim() ? input.reason.trim().slice(0, 500) : null) : null,
      updated_by: input.updatedBy,
      updated_at: new Date().toISOString(),
    })
    .eq('scope', input.scope);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
