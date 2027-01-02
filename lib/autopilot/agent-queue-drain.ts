import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createSupabaseLaneStore,
  createSupabaseLizzyStore,
  drainLaneQueue,
  drainLizzyQueue,
  type LizzyDrainSummary,
  type LizzyEngineDeps,
} from '@/lib/ai/lizzy/engine';
import { drainUnifiedTasks, type UnifiedDrainSummary, type UnifiedEngineDeps } from '@/lib/ai/unified/executors';
import { recoverStaleAiTasks } from '@/lib/devstudio/os/task-runner';
import { recordLizzyFeedHealth, type LizzyFeedHealth } from '@/lib/ai/lizzy/feed-health';
import { recordParisFeedHealth, type ParisFeedHealth } from '@/lib/ai/paris/feed-health';
import { recordLaneFeedHealth, type LaneFeedHealth } from '@/lib/ai/lanes/feed-health';
import { recordAllPersonaFeedHealth, type PersonaFeedHealth } from '@/lib/ai/personas/feed-health';
import { recordQueueWatch, type QueueWatchVerdict } from '@/lib/ai/paris/queue-watch';
import { recordCredentialHealth, type CredentialHealth } from '@/lib/ai/paris/credential-health';
import { runMachineryGapWatch, type MachineryGapWatchSummary } from '@/lib/ai/paris/machinery-gaps';
import { drainStudioSteps, type StudioStepDrainSummary } from '@/lib/devstudio/studio-step-drain';
import {
  cancelRetiredProviderApprovals,
  runStudioBacklogDisposition,
  type StudioDispositionSummary,
} from '@/lib/devstudio/studio-backlog-disposition';

export type AgentQueueDrainStage =
  | 'lizzy' | 'ellie' | 'ellis' | 'zora' | 'unified' | 'stale_recovery'
  | 'studio_disposition' | 'studio_steps' | 'queue_watch' | 'credential_health'
  | 'machinery_gaps';

export interface AgentQueueDrainStageError {
  stage: AgentQueueDrainStage;
  message: string;
}

export interface AgentQueueDrainResult {
  lizzy: LizzyDrainSummary | null;
  unified: UnifiedDrainSummary | null;
  staleRecovered: number | null;
  errors: AgentQueueDrainStageError[];
  /** Lane drains added Dec 23, 2026 (ZORA/ELLIE wiring): the insert
   * wake-up and the restored 5-minute sweep run this runner, and
   * before this change it never claimed ELLIE or ZORA lane rows —
   * ZORA's producer would have fed a queue with no consumer here. */
  ellie?: LizzyDrainSummary | null;
  /** ELLIS lane drain (Jan 1, 2027): the dedicated
   * infrastructure/database lane the adopted spec separates from
   * ELLIE — database census + infrastructure health reads. */
  ellis?: LizzyDrainSummary | null;
  zora?: LizzyDrainSummary | null;
  /** LIZZY feed heartbeat + staleness verdict for this drain. Kept
   * out of `errors`: a feed-health recording failure must not strand
   * the drains, and a stale verdict is a signal, not a drain error. */
  feed?: (LizzyFeedHealth & { recorded: boolean }) | null;
  /** PARIS tick watchdog (owner cure, Dec 23, 2026): heartbeat +
   * staleness verdict + monitor refire for the repair tick, recorded
   * on the same drain cadence. Kept out of `errors` for the same
   * reason as LIZZY's feed: a recording failure must not strand the
   * drains, and a stale verdict is a signal, not a drain error. */
  parisFeed?: (ParisFeedHealth & { recorded: boolean; refired: boolean }) | null;
  /** ELLIE + ZORA lane feed health (Jan 1, 2027): the two lanes
   * drain real work on this same sweep but had no watchdog at
   * all — their registry status was the static seed value while
   * they completed tasks. Same isolation as the other watchdogs:
   * a recording failure is a missing heartbeat on the next cycle,
   * never a stranded drain. */
  ellieFeed?: (LaneFeedHealth & { recorded: boolean }) | null;
  /** ELLIS lane feed health (Jan 1, 2027): ELLIS drains on this
   * same sweep from the day his lane was built, so his watchdog
   * starts with the lane — never the ELLIE/ZORA gap of a working
   * lane with a static registry status. Same isolation. */
  ellisFeed?: (LaneFeedHealth & { recorded: boolean }) | null;
  zoraFeed?: (LaneFeedHealth & { recorded: boolean }) | null;
  /** Builder-persona feed health (Jan 2, 2027, Crew 3 item 2): the
   * ten Dev Studio builder personas execute real work keyed on
   * ai_tasks.agent_id but had no watchdog — their registry status
   * was the static seed. recordAllPersonaFeedHealth derives each
   * persona's status from its own execution evidence on this same
   * cadence, with per-persona failure isolation inside the module.
   * Same isolation as the lane watchdogs. */
  personaFeeds?: Record<string, (PersonaFeedHealth & { recorded: boolean }) | null> | null;
  /** Anti-queue watcher (owner regime, Dec 24, 2026): critical-workflow
   * runs (tick + deploys) that sit queued past threshold are cancelled,
   * re-dispatched, and — for tick jobs — re-woken on the JIT runner
   * service; a live build lagging the main tip re-fires deployment
   * coordination. Same isolation as the feed watchdogs. */
  queueWatch?: (QueueWatchVerdict & { recorded: boolean; remedied: string[] }) | null;
  /** Credential self-test (owner self-healing standard, Dec 24, 2026):
   * a harmless GitHub App mint + read per cycle, recorded on PARIS's
   * heartbeat; healed failures stay silent, an unhealed one alarms. */
  credentialHealth?: (CredentialHealth & { recorded: boolean }) | null;
  /** Machinery-gap watch (owner self-healing doctrine, Dec 24, 2026):
   * censuses the refusal-less wall shapes (undispatched worker-created
   * Studio runs; dependency-blocked repairs whose source error is a
   * planner rejection), files each wall as ONE gap with its blocked
   * work as dependents, enqueues the missing machinery as a PARIS
   * build item, and re-tests landed walls against their dependents'
   * real state — a gap closes only when the blocked work moves. */
  machineryGaps?: (MachineryGapWatchSummary & { recorded: boolean }) | null;
  /** Studio backlog disposition (Dec 23, 2026): closes the historical
   * non-terminal studio_run_steps clusters with recorded reasons —
   * chat bookkeeping graphs, orphans under terminal runs,
   * retired-provider blocks, stale projections, dead dependency
   * chains — plus retired-provider approval cancellations on the
   * task queue. Nothing is deleted; every closure is recorded. */
  studioDisposition?: (StudioDispositionSummary & { retiredApprovalsCancelled: number }) | null;
  /** Studio step drain (Dec 23, 2026): resumes checkpointed studio
   * runs in the background — the driver the run graph never had, so
   * a plan whose request ended mid-loop no longer strands its steps. */
  studioSteps?: StudioStepDrainSummary | null;
}

/**
 * The agent queue drain: claim and execute queued agent work from the
 * ONE ai_tasks queue — Lizzy's production queue, the ELLIE and ZORA
 * lane queues, the unified four-agent surface (PARIS repairs, ELLIE
 * checks, LIZZY produces, ZORA verifies), stale Studio task
 * recovery, the Studio backlog disposition (recorded closure of the
 * historical non-terminal studio_run_steps clusters), and the Studio
 * step drain (background resumption of checkpointed studio runs —
 * added Dec 23, 2026 with the disposition, when the census proved
 * studio steps had no background driver at all).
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
 * Invocation (Dec 23, 2026): the drain is event-driven AND clocked.
 * Creating a task fires it immediately (lib/autopilot/agent-queue-trigger.ts
 * in-process, plus a database trigger on ai_tasks that calls
 * /api/cron/agent-queue-drain over HTTP for inserts no app code sees —
 * migration 20261213180000, widened to every lane and to 'pending'
 * rows by 20261223070000). IN ADDITION, the GitHub cron scheduler's
 * every-5-minutes queue-processors job calls the drain routes as a
 * sweep: the insert-only design shipped Dec 14, 2026 left LIZZY
 * silent for nine days when no producer inserted work, so the clock
 * Elizabeth ordered restored now backstops the events. The daily tick
 * and the manual workflow_dispatch call this same runner as further
 * backstops — one implementation, and no schedule the queue waits on.
 *
 * Every stage is isolated: a stage that throws is recorded in
 * `errors` and never strands the stages after it.
 */
export async function runAgentQueueDrain(
  db: SupabaseClient,
  deps: UnifiedEngineDeps = {},
  // Lane-engine deps for the three lane drains below — in particular
  // the crew-review hosting contract (hostDeadlineAt): hosts of this
  // runner declare the budget a hosted review must fit inside, and
  // crew pieces defer to a host that can outlive them (Dec 27, 2026).
  laneDeps: LizzyEngineDeps = {},
): Promise<AgentQueueDrainResult> {
  const result: AgentQueueDrainResult = {
    lizzy: null, ellie: null, ellis: null, zora: null, unified: null, staleRecovered: null, feed: null,
    parisFeed: null, ellieFeed: null, ellisFeed: null, zoraFeed: null, personaFeeds: null, studioDisposition: null, studioSteps: null, errors: [],
    queueWatch: null, credentialHealth: null, machineryGaps: null,
  };

  try {
    // Limit 25 (was 10): the pre-Dec 14 LIZZY backlog is 13 claimable
    // rows; one sweep must be able to claim all of it.
    result.lizzy = await drainLizzyQueue(createSupabaseLizzyStore(db), laneDeps, 25);
  } catch (error) {
    result.errors.push({
      stage: 'lizzy',
      message: error instanceof Error ? error.message : 'lizzy_drain_failed',
    });
  }

  try {
    result.ellie = await drainLaneQueue(createSupabaseLaneStore(db, 'ELLIE'), laneDeps, 10, 'ELLIE');
  } catch (error) {
    result.errors.push({
      stage: 'ellie',
      message: error instanceof Error ? error.message : 'ellie_drain_failed',
    });
  }

  try {
    result.ellis = await drainLaneQueue(createSupabaseLaneStore(db, 'ELLIS'), laneDeps, 10, 'ELLIS');
  } catch (error) {
    result.errors.push({
      stage: 'ellis',
      message: error instanceof Error ? error.message : 'ellis_drain_failed',
    });
  }

  try {
    result.zora = await drainLaneQueue(createSupabaseLaneStore(db, 'ZORA'), laneDeps, 10, 'ZORA');
  } catch (error) {
    result.errors.push({
      stage: 'zora',
      message: error instanceof Error ? error.message : 'zora_drain_failed',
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
    // Disposition before the step drain: dead steps are closed with
    // their reasons recorded first, so the driver only ever spends
    // its bounded passes on runs that can genuinely advance.
    const disposition = await runStudioBacklogDisposition(db);
    const retired = await cancelRetiredProviderApprovals(db);
    result.studioDisposition = { ...disposition, retiredApprovalsCancelled: retired.cancelled };
  } catch (error) {
    result.errors.push({
      stage: 'studio_disposition',
      message: error instanceof Error ? error.message : 'studio_disposition_failed',
    });
  }

  try {
    result.studioSteps = await drainStudioSteps(db);
  } catch (error) {
    result.errors.push({
      stage: 'studio_steps',
      message: error instanceof Error ? error.message : 'studio_step_drain_failed',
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

  try {
    result.feed = await recordLizzyFeedHealth(db);
  } catch {
    // Feed tracing must never strand the drains; the next drain's
    // heartbeat gap is itself the signal that recording failed.
    result.feed = null;
  }

  try {
    result.parisFeed = await recordParisFeedHealth(db);
  } catch {
    // Same isolation as the LIZZY feed: the watchdog must never strand
    // the drains; a missing heartbeat is itself the staleness signal.
    result.parisFeed = null;
  }

  try {
    result.ellieFeed = await recordLaneFeedHealth(db, 'ELLIE');
  } catch {
    // Same isolation as the LIZZY feed: the watchdog must never strand
    // the drains; a missing heartbeat is itself the staleness signal.
    result.ellieFeed = null;
  }

  try {
    result.ellisFeed = await recordLaneFeedHealth(db, 'ELLIS');
  } catch {
    result.ellisFeed = null;
  }

  try {
    result.zoraFeed = await recordLaneFeedHealth(db, 'ZORA');
  } catch {
    result.zoraFeed = null;
  }

  try {
    result.personaFeeds = await recordAllPersonaFeedHealth(db);
  } catch {
    // Same isolation as the lane watchdogs (per-persona failures are
    // already isolated inside the module; this guards the loop
    // itself): a persona-feed failure must never strand the drains.
    result.personaFeeds = null;
  }

  try {
    result.queueWatch = await recordQueueWatch(db);
  } catch {
    // Same isolation: a watcher failure is visible as a missing
    // heartbeat on the next cycle, never as a stranded drain.
    result.queueWatch = null;
  }

  try {
    result.credentialHealth = await recordCredentialHealth(db);
  } catch {
    result.credentialHealth = null;
  }

  try {
    result.machineryGaps = await runMachineryGapWatch(db);
  } catch {
    // Same isolation as the watchdogs: a gap-watch failure is visible
    // as a missing heartbeat on the next cycle, never a stranded drain.
    result.machineryGaps = null;
  }

  return result;
}
