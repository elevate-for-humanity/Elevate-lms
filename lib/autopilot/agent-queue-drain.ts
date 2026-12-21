import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseLizzyStore, drainLizzyQueue, type LizzyDrainSummary } from '@/lib/ai/lizzy/engine';
import { drainUnifiedTasks, type UnifiedDrainSummary, type UnifiedEngineDeps } from '@/lib/ai/unified/executors';
import { recoverStaleAiTasks } from '@/lib/devstudio/os/task-runner';

export type AgentQueueDrainStage = 'lizzy' | 'unified' | 'stale_recovery';

export interface AgentQueueDrainStageError {
  stage: AgentQueueDrainStage;
  message: string;
}

export interface AgentQueueDrainResult {
  lizzy: LizzyDrainSummary | null;
  unified: UnifiedDrainSummary | null;
  staleRecovered: number | null;
  errors: AgentQueueDrainStageError[];
}

/**
 * The agent queue drain: claim and execute queued agent work from the
 * ONE ai_tasks queue — Lizzy's production queue, the unified four-agent
 * surface (PARIS repairs, ELLIE checks, LIZZY produces, ZORA verifies),
 * and stale Studio task recovery.
 *
 * Why this runner exists (root cause, Dec 13, 2026): these drains were
 * previously reachable ONLY inside the daily platform autopilot tick,
 * whose single scheduled trigger is the GitHub cron scheduler's
 * daily-morning job (08:00 UTC). A queued UNIFIED task could therefore
 * wait a full day — longer when GitHub delayed the schedule, as it did
 * on Dec 13 when the "8 AM" run executed at 23:26 UTC — before any
 * engine claimed it. The engines production proof row sat at
 * status='queued', attempts=0 for its entire watch window for exactly
 * this reason: the drain code was correct, but nothing invoked it on a
 * queue cadence.
 *
 * The drain is event-driven: creating a task fires it immediately
 * (lib/autopilot/agent-queue-trigger.ts in-process, plus a database
 * trigger on ai_tasks that calls /api/cron/agent-queue-drain over
 * HTTP for inserts no app code sees — migration 20261213180000).
 * The daily tick and the manual workflow_dispatch call this same
 * runner as backstops — one implementation, and no schedule the
 * queue waits on.
 *
 * Every stage is isolated: a stage that throws is recorded in
 * `errors` and never strands the stages after it.
 */
export async function runAgentQueueDrain(
  db: SupabaseClient,
  deps: UnifiedEngineDeps = {},
): Promise<AgentQueueDrainResult> {
  const result: AgentQueueDrainResult = { lizzy: null, unified: null, staleRecovered: null, errors: [] };

  try {
    result.lizzy = await drainLizzyQueue(createSupabaseLizzyStore(db), {}, 10);
  } catch (error) {
    result.errors.push({
      stage: 'lizzy',
      message: error instanceof Error ? error.message : 'lizzy_drain_failed',
    });
  }

  try {
    result.unified = await drainUnifiedTasks(db, deps, 5);
  } catch (error) {
    result.errors.push({
      stage: 'unified',
      message: error instanceof Error ? error.message : 'unified_drain_failed',
    });
  }

  try {
    result.staleRecovered = await recoverStaleAiTasks(db);
  } catch (error) {
    result.errors.push({
      stage: 'stale_recovery',
      message: error instanceof Error ? error.message : 'engineering_reconcile_failed',
    });
  }

  return result;
}
