/**
 * lib/ai/lizzy/recovery.ts
 *
 * Stranded-LIZZY recovery disposition (Item 3, part B).
 *
 * Live baseline (Dec 6, 2026, production SELECTs): LIZZY rows in
 * `ai_tasks` — failed 107, awaiting_approval 27, blocked 21,
 * completed 142, queued 19 (created Oct 3–29, stranded), running 4
 * (Nov 23–24, stuck; all four are `openhands.execute` rows),
 * cancelled 1. By tool: openhands.execute failed 35 /
 * awaiting_approval 19 / running 4; browser.execute failed 27;
 * courses.generate failed 13; studio.engineering.execute failed 12.
 *
 * This module CLASSIFIES each such row and, when applied, records the
 * disposition on the row itself. Three buckets:
 *
 *   REQUEUE   — genuinely recoverable: reset to `queued` so the Lizzy
 *               engine (lib/ai/lizzy/engine.ts) runs it on its next
 *               drain. The original status and the reason are stamped
 *               into `result_json.lizzy_recovery`.
 *   WRITE-OFF — not recoverable: moved to the terminal `cancelled`
 *               status with the per-class reason recorded in
 *               `error_message` and `result_json.lizzy_recovery`.
 *               Historical evidence is preserved — nothing is deleted.
 *   LEAVE     — never auto-touched. `awaiting_approval` rows are human
 *               decisions (27 rows, including 19 OwnEngine rows): the
 *               recovery routine does not mutate them in any way.
 *               Terminal rows (completed/cancelled), still-fresh
 *               `running` rows, and rows already dispositioned are
 *               also LEAVE.
 *
 * IDEMPOTENT: every mutation stamps `result_json.lizzy_recovery`, and
 * the classifier returns LEAVE for any row already stamped, so a
 * second run changes nothing.
 *
 * PRODUCTION APPLICATION: this routine has NOT been run against
 * production. The parent applies it after merge/deploy — either by
 * running `applyLizzyRecovery` from a deployed job, or via the SQL
 * equivalent in scripts/lizzy-recovery.sql through the signed-in SQL
 * editor. Until then the production counts remain the Dec 6 baseline.
 */

import { getAITool } from '@/lib/ai/tools/registry';
import {
  RETIRED_OPENHANDS_TOOL,
  type LizzyTaskRow,
  type LizzyTaskStore,
} from './engine';

export const LIZZY_RECOVERY_ID = 'lizzy-recovery-v1';
export const LIZZY_MAX_REQUEUE_ATTEMPTS = 3;
/** A `running` row older than this is stale, not working. The 4 stuck
 * production rows date from Nov 23–24, 2026 — weeks past this bound. */
export const LIZZY_STALE_RUNNING_MS = 6 * 60 * 60 * 1000;

export type LizzyRecoveryBucket = 'REQUEUE' | 'WRITE_OFF' | 'LEAVE';

export type LizzyClassification = {
  bucket: LizzyRecoveryBucket;
  /** Machine-readable reason code, recorded on the row for REQUEUE/WRITE_OFF. */
  reason: string;
  /** Human-readable explanation, recorded on the row for WRITE_OFF. */
  detail: string;
};

const REQUEUE_TOOLS = new Set(['courses.generate', 'studio.engineering.execute']);
const APPROVAL_STATUSES = new Set(['awaiting_approval', 'pending_approval']);
const TERMINAL_STATUSES = new Set(['completed', 'cancelled']);

function recoveryStamp(row: LizzyTaskRow): Record<string, unknown> | null {
  const stamp = (row.result_json as Record<string, unknown> | null)?.lizzy_recovery;
  return stamp && typeof stamp === 'object' ? (stamp as Record<string, unknown>) : null;
}

function ageMs(row: LizzyTaskRow, now: Date): number {
  const stamp = row.started_at ?? row.created_at;
  if (!stamp) return Number.POSITIVE_INFINITY;
  const parsed = Date.parse(stamp);
  return Number.isNaN(parsed) ? Number.POSITIVE_INFINITY : now.getTime() - parsed;
}

/**
 * Pure classifier — no I/O. The same function drives the applied
 * routine, the dry run, and the unit tests, so the disposition table in
 * the Item 3 footnote is exactly what the code does.
 */
export function classifyLizzyRecovery(
  row: LizzyTaskRow,
  now: Date = new Date(),
): LizzyClassification {
  if (recoveryStamp(row)) {
    return {
      bucket: 'LEAVE',
      reason: 'ALREADY_DISPOSITIONED',
      detail: 'Row already carries a lizzy_recovery disposition; recovery is idempotent and never re-processes it.',
    };
  }

  const status = String(row.status ?? '').toLowerCase();
  const tool = row.tool_name ?? null;
  const attempts = Number(row.attempts ?? 0);

  // Human decisions are never auto-touched — checked before everything.
  if (APPROVAL_STATUSES.has(status)) {
    return {
      bucket: 'LEAVE',
      reason: 'AWAITING_HUMAN_APPROVAL',
      detail: 'Awaiting-approval rows are human decisions. Recovery never mutates them, including the 19 pinned to the retired OwnEngine tool — a human must approve or reject each one.',
    };
  }

  if (TERMINAL_STATUSES.has(status)) {
    return {
      bucket: 'LEAVE',
      reason: 'TERMINAL',
      detail: 'Row is already in a terminal status; historical record preserved as-is.',
    };
  }

  if (status === 'running') {
    if (ageMs(row, now) < LIZZY_STALE_RUNNING_MS) {
      return {
        bucket: 'LEAVE',
        reason: 'RUNNING_WITHIN_STALE_WINDOW',
        detail: 'Running row is still inside the stale window; the permanent sweeper (Item 9) owns it once it ages out.',
      };
    }
    if (tool === RETIRED_OPENHANDS_TOOL) {
      return {
        bucket: 'WRITE_OFF',
        reason: 'STALE_RUNNING_OWN_ENGINE_RETIRED',
        detail: 'Stuck running since before the stale window on openhands.execute, a retired provider. Its provider receipt can never settle and it can never be re-dispatched; written off with this reason recorded. (All 4 stuck production rows, Nov 23–24 2026, are this class.)',
      };
    }
    if (tool && REQUEUE_TOOLS.has(tool)) {
      return {
        bucket: 'REQUEUE',
        reason: 'STALE_RUNNING_RECLAIMED',
        detail: 'Stale running row on a tool the Lizzy engine can execute; reclaimed to queued for a fresh attempt under the new engine.',
      };
    }
    const registered = tool ? getAITool(tool) : null;
    if (registered?.idempotent) {
      return {
        bucket: 'REQUEUE',
        reason: 'STALE_RUNNING_RECLAIMED',
        detail: 'Stale running row on a registered idempotent tool; reclaimed to queued for a fresh attempt under the new engine.',
      };
    }
    return {
      bucket: 'WRITE_OFF',
      reason: 'STALE_RUNNING_NOT_REPLAYABLE',
      detail: 'Stale running row whose tool is missing, unregistered, or non-idempotent; replaying it could duplicate a side effect, so it is written off with this reason recorded.',
    };
  }

  if (status === 'queued' || status === 'planning' || status === 'pending') {
    if (tool === RETIRED_OPENHANDS_TOOL) {
      return {
        bucket: 'WRITE_OFF',
        reason: 'OWN_ENGINE_RETIRED',
        detail: 'Queued task pinned to openhands.execute, a retired provider with no execution path. Written off; a replacement task would be planned to the owned studio.engineering.execute path.',
      };
    }
    if (tool === 'browser.execute') {
      return {
        bucket: 'WRITE_OFF',
        reason: 'BROWSER_SESSION_NOT_REPLAYABLE',
        detail: 'Queued browser.execute task from the stranded Oct 2026 queue; its authenticated browser session no longer exists, so the task cannot be replayed as created.',
      };
    }
    if (!tool || REQUEUE_TOOLS.has(tool)) {
      return {
        bucket: 'REQUEUE',
        reason: 'STRANDED_QUEUE_SUPPORTED_TOOL',
        detail: 'Stranded queued task the Lizzy engine can execute (production tool or advisory/produce command); requeued for the new engine.',
      };
    }
    const registered = getAITool(tool);
    if (registered?.idempotent) {
      return {
        bucket: 'REQUEUE',
        reason: 'STRANDED_QUEUE_SUPPORTED_TOOL',
        detail: 'Stranded queued task on a registered idempotent tool; requeued for the new engine.',
      };
    }
    return {
      bucket: 'WRITE_OFF',
      reason: 'UNSUPPORTED_TOOL',
      detail: `Queued task names tool ${tool}, which is unregistered or non-idempotent; it cannot be safely replayed and is written off with this reason recorded.`,
    };
  }

  if (status === 'failed') {
    if (tool === RETIRED_OPENHANDS_TOOL) {
      return {
        bucket: 'WRITE_OFF',
        reason: 'OWN_ENGINE_RETIRED',
        detail: 'Failed on openhands.execute, a retired provider. The failure belongs to a dead execution path; written off with this reason recorded.',
      };
    }
    if (tool === 'browser.execute') {
      return {
        bucket: 'WRITE_OFF',
        reason: 'BROWSER_SESSION_NOT_REPLAYABLE',
        detail: 'Failed browser.execute task; browser work is session-bound and the original session is gone, so the failure cannot be replayed as created.',
      };
    }
    if (attempts >= LIZZY_MAX_REQUEUE_ATTEMPTS) {
      return {
        bucket: 'WRITE_OFF',
        reason: 'RETRY_BUDGET_EXHAUSTED',
        detail: `Task already attempted ${attempts} times (budget ${LIZZY_MAX_REQUEUE_ATTEMPTS}); written off instead of looping forever.`,
      };
    }
    if (!tool || REQUEUE_TOOLS.has(tool)) {
      return {
        bucket: 'REQUEUE',
        reason: 'FAILED_SUPPORTED_TOOL',
        detail: 'Failed task on a production tool (or advisory/produce command) the Lizzy engine now executes; requeued for a genuine attempt under the new engine.',
      };
    }
    const registered = getAITool(tool);
    if (registered?.idempotent) {
      return {
        bucket: 'REQUEUE',
        reason: 'FAILED_SUPPORTED_TOOL',
        detail: 'Failed task on a registered idempotent tool; requeued for a genuine attempt under the new engine.',
      };
    }
    return {
      bucket: 'WRITE_OFF',
      reason: 'UNSUPPORTED_TOOL',
      detail: `Failed task names tool ${tool}, which is unregistered or non-idempotent; it cannot be safely replayed and is written off with this reason recorded.`,
    };
  }

  if (status === 'blocked') {
    return {
      bucket: 'WRITE_OFF',
      reason: 'BLOCKED_CAPABILITY_UNAVAILABLE',
      detail: 'Blocked rows were closed by the task runner because a required capability was unavailable (missing credential/authorization). Re-running without the capability restored would strand them again; written off with this reason recorded. Restoring the capability means creating a new task, not resurrecting this row.',
    };
  }

  return {
    bucket: 'LEAVE',
    reason: 'UNRECOGNIZED_STATUS',
    detail: `Status "${row.status}" is not a class the recovery routine handles; left untouched for human review.`,
  };
}

export type LizzyRecoverySummary = {
  scanned: number;
  requeued: number;
  writtenOff: number;
  left: number;
  /** Counts keyed `${bucket}:${reason}`. */
  byReason: Record<string, number>;
  dryRun: boolean;
};

/** Statuses the recovery routine scans. Terminal rows are included so
 * the summary accounts for every LIZZY row it looked at. */
export const LIZZY_RECOVERY_SCAN_STATUSES = [
  'failed',
  'blocked',
  'queued',
  'planning',
  'pending',
  'running',
  'awaiting_approval',
  'pending_approval',
  'completed',
  'cancelled',
] as const;

/**
 * Apply the disposition. With `dryRun: true` nothing is written and the
 * summary reports what WOULD change. Idempotent: a second applied run
 * reports every previously dispositioned row as LEAVE /
 * ALREADY_DISPOSITIONED and writes nothing.
 */
export async function applyLizzyRecovery(
  store: LizzyTaskStore,
  options: { now?: Date; dryRun?: boolean } = {},
): Promise<LizzyRecoverySummary> {
  const now = options.now ?? new Date();
  const dryRun = options.dryRun === true;
  const rows = await store.fetchTasks(LIZZY_RECOVERY_SCAN_STATUSES);
  const summary: LizzyRecoverySummary = {
    scanned: rows.length,
    requeued: 0,
    writtenOff: 0,
    left: 0,
    byReason: {},
    dryRun,
  };

  for (const row of rows) {
    const classification = classifyLizzyRecovery(row, now);
    const key = `${classification.bucket}:${classification.reason}`;
    summary.byReason[key] = (summary.byReason[key] ?? 0) + 1;

    if (classification.bucket === 'LEAVE') {
      summary.left += 1;
      continue;
    }
    if (dryRun) {
      if (classification.bucket === 'REQUEUE') summary.requeued += 1;
      else summary.writtenOff += 1;
      continue;
    }

    const stamp = {
      recovery: LIZZY_RECOVERY_ID,
      disposition: classification.bucket,
      reason: classification.reason,
      detail: classification.detail,
      from_status: row.status,
      from_tool: row.tool_name ?? null,
      at: now.toISOString(),
    };
    const patch: Record<string, unknown> =
      classification.bucket === 'REQUEUE'
        ? {
            status: 'queued',
            error_message: null,
            started_at: null,
            completed_at: null,
            result_json: { ...(row.result_json ?? {}), lizzy_recovery: stamp },
            updated_at: now.toISOString(),
          }
        : {
            status: 'cancelled',
            error_message: `${classification.reason}: ${classification.detail}`.slice(0, 2000),
            completed_at: now.toISOString(),
            result_json: { ...(row.result_json ?? {}), lizzy_recovery: stamp },
            updated_at: now.toISOString(),
          };

    const applied = await store.updateTask(row.id, patch, {
      expectedStatus: row.status,
      expectedAttempts: row.attempts ?? null,
    });
    // A lost race means another runner dispositioned or claimed the row
    // first — count it as left, never force the write.
    if (!applied) {
      summary.left += 1;
      continue;
    }
    if (classification.bucket === 'REQUEUE') summary.requeued += 1;
    else summary.writtenOff += 1;
  }

  return summary;
}
