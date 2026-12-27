import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { runAgentQueueDrain, type AgentQueueDrainResult } from './agent-queue-drain';
import type { UnifiedEngineDeps } from '@/lib/ai/unified/executors';

export interface AgentQueueTriggerDeps {
  /** Test seam: replace the drain runner. Defaults to runAgentQueueDrain. */
  runDrain?: (db: SupabaseClient, deps: UnifiedEngineDeps) => Promise<AgentQueueDrainResult>;
  /** Test seam: replace the loud error sink. Defaults to logger.error. */
  logError?: (message: string, meta: Record<string, unknown>) => void;
}

export interface AgentQueueTrigger {
  /**
   * Fire-and-forget: schedules a drain and returns immediately. The
   * caller (a task insert path) never waits for the drain and never
   * fails because of it — every drain failure is caught and logged.
   */
  fire(db: SupabaseClient, deps?: UnifiedEngineDeps): void;
  /** Resolves once no drain is running and no rerun is pending. */
  whenIdle(): Promise<void>;
  /** Diagnostics for tests and health surfaces. */
  state(): { running: boolean; rerunRequested: boolean; drainsCompleted: number };
}

/**
 * The event trigger for the agent queue (Dec 13, 2026, Elizabeth's
 * direction: "get rid of those ticks so it can run whenever we want
 * it to run").
 *
 * The queue drains (lib/autopilot/agent-queue-drain.ts) used to be
 * reachable only on a schedule — first the daily autopilot tick, then
 * the every-5-minutes cron job. This trigger removes the schedule
 * from the critical path: the moment a task row is created, the drain
 * fires. Call sites are the in-process creation paths (createAiTask,
 * the unified workflows route) plus a database trigger on
 * public.ai_tasks (migration 20261213180000) that wakes the same
 * drain over HTTP for inserts no app code sees — direct SQL, the
 * studio-task binding RPC, Lizzy child rows. The daily tick and the
 * manual workflow_dispatch remain as backstops, not as the cadence
 * queued work waits on.
 *
 * Concurrency: triggers coalesce. While a drain is in flight, a fire
 * requests exactly one additional pass (the in-flight drain's fetch
 * may predate the new row). Drains themselves are claim-fenced
 * (optimistic status+attempts updates in drainUnifiedTasks and
 * Lizzy's store), so even two drains running truly concurrently —
 * e.g. this trigger racing the database webhook — claim each row
 * exactly once. A fire on an empty queue costs one drain whose three
 * stage fetches return nothing.
 */
export function createAgentQueueTrigger(triggerDeps: AgentQueueTriggerDeps = {}): AgentQueueTrigger {
  const runDrain =
    triggerDeps.runDrain ??
    // In-process drains run detached inside arbitrary requests whose
    // remaining budget is unknowable, so they declare no hosting
    // budget at all: crew reviews defer to the ai-lanes-drain tick
    // (the drain chain in lib/ai/deadline-chain.ts); all other lane
    // and unified work drains here as before.
    ((db: SupabaseClient, deps: UnifiedEngineDeps) =>
      runAgentQueueDrain(db, deps, { hostDeadlineAt: Date.now() }));
  const logError =
    triggerDeps.logError ??
    ((message: string, meta: Record<string, unknown>) => logger.error(message, meta));

  let running = false;
  let rerunRequested = false;
  let drainsCompleted = 0;
  let flight: Promise<void> | null = null;
  let flightDb: SupabaseClient | null = null;
  let flightDeps: UnifiedEngineDeps = {};

  async function drainLoop(): Promise<void> {
    try {
      do {
        rerunRequested = false;
        try {
          const result = await runDrain(flightDb as SupabaseClient, flightDeps);
          drainsCompleted += 1;
          if (result.errors.length > 0) {
            logError(
              '[agent-queue-trigger] drain finished with stage errors; affected work stays queued for the next trigger or the daily tick backstop',
              {
                errors: result.errors,
                lizzyClaimed: result.lizzy?.claimed ?? null,
                unifiedClaimed: result.unified?.claimed ?? null,
              },
            );
          }
        } catch (error) {
          logError('[agent-queue-trigger] drain runner threw; queued work is unaffected and stays claimable', {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      } while (rerunRequested);
    } finally {
      running = false;
      flight = null;
      flightDb = null;
      flightDeps = {};
    }
  }

  return {
    fire(db: SupabaseClient, deps: UnifiedEngineDeps = {}): void {
      if (running) {
        rerunRequested = true;
        return;
      }
      running = true;
      flightDb = db;
      flightDeps = deps;
      flight = drainLoop();
      // drainLoop never rejects — every failure inside it is caught
      // and logged — but guard anyway so no future change can turn a
      // trigger into an unhandled rejection inside the inserting
      // request.
      flight.catch(() => undefined);
    },
    async whenIdle(): Promise<void> {
      while (flight) {
        await flight;
      }
    },
    state(): { running: boolean; rerunRequested: boolean; drainsCompleted: number } {
      return { running, rerunRequested, drainsCompleted };
    },
  };
}

const defaultTrigger = createAgentQueueTrigger();

/**
 * Fire the agent queue drain on the shared in-process trigger. This
 * is the call the task creation paths make right after an insert.
 */
export function fireAgentQueueDrain(db: SupabaseClient, deps: UnifiedEngineDeps = {}): void {
  defaultTrigger.fire(db, deps);
}

/** Test/health helper: resolves when the shared trigger is idle. */
export function agentQueueTriggerIdle(): Promise<void> {
  return defaultTrigger.whenIdle();
}
