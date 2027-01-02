/**
 * lib/ai/lizzy/feed-health.ts
 *
 * LIZZY feed-stop tracing (Dec 23, 2026).
 *
 * LIZZY stopped on Dec 14, 2026 and nobody knew for nine days: her
 * 5-minute queue sweep had been removed in a redesign, no producer
 * inserted work, and nothing anywhere recorded her silence. This
 * module makes a repeat announce itself:
 *
 *   - Every drain (agent-queue-drain runner and the ai-lanes-drain
 *     route) records a feed heartbeat on LIZZY's ai_agents record
 *     (metadata.lizzy_feed): when the drain last ran, when a LIZZY
 *     task last completed, how much claimable work is waiting, and
 *     the age of the oldest waiting row.
 *   - The pure evaluator below turns those facts into a staleness
 *     verdict. A stale verdict with a backlog also raises one
 *     durable admin notification per day (idempotent, the same
 *     pattern as the ZORA secret alarm in lib/ai/zora-alarm.ts).
 *
 * Stale means any of:
 *   - claimable work is waiting and nothing has completed within
 *     LIZZY_FEED_STALE_AFTER_MS (24h) — work is arriving and not
 *     finishing;
 *   - the oldest claimable row has waited longer than
 *     LIZZY_FEED_STALE_AFTER_MS — the backlog itself is stranded;
 *   - no drain heartbeat exists within
 *     LIZZY_DRAIN_HEARTBEAT_STALE_AFTER_MS (30 min) — the sweeper
 *     itself has stopped, which is exactly how Dec 14 happened.
 *
 * Claimable means DRAIN-ELIGIBLE (owner cure, Jan 1, 2027): this
 * watchdog counts only the rows the lane drain can actually claim,
 * judged by the engine's own eligibility predicate
 * (isDrainEligibleTask in lib/ai/lizzy/engine.ts) — the single
 * definition both sides share. Before this cure the count used
 * status alone, so rows the drain is forbidden to touch by design
 * (Studio-bound rows that must run under their operator's auth
 * context, automatic-mode rows owned by another executor,
 * approval-gated rows) were counted as stranded LIZZY backlog
 * forever: on Jan 1, 2027 all 23 counted rows were ineligible
 * (17 Studio-bound, 6 automatic-mode), LIZZY sat at a permanent
 * false 'error' while completing work the same hour, and a real
 * feed stop would have been invisible inside the false alarm.
 * Rows waiting but ineligible are still recorded in the heartbeat
 * (ineligible_waiting) — visible, never counted as her backlog.
 *
 * Status derivation (owner cure, Jan 1, 2027 — unified engineering
 * team spec): the ai_agents status written here is DERIVED from
 * execution evidence — 'error' when stale, 'active' when a task
 * completed inside the staleness window, otherwise 'idle' standby.
 * Before this cure the write was `health.stale ? 'error' : 'idle'`,
 * so a LIZZY completing work all day still reported 'idle'.
 */

import { logger } from '@/lib/logger';
import { LIZZY_CLAIMABLE_STATUSES, isDrainEligibleTask } from './engine';
import { recordAgentStatusSnapshot } from '@/lib/ai/lane-recording';

export const LIZZY_FEED_STALE_AFTER_MS = 24 * 60 * 60 * 1000;
export const LIZZY_DRAIN_HEARTBEAT_STALE_AFTER_MS = 30 * 60 * 1000;

export interface LizzyFeedFacts {
  now: Date;
  lastDrainAt: string | null;
  lastCompletedAt: string | null;
  claimableCount: number;
  oldestClaimableAt: string | null;
}

export type LizzyOperationalStatus = 'active' | 'idle' | 'error';

export interface LizzyFeedHealth {
  stale: boolean;
  reasons: string[];
  /** Operational status derived from execution evidence (Jan 1, 2027):
   * 'error' when stale, 'active' when a task completed inside the
   * staleness window, otherwise 'idle' standby. */
  operationalStatus: LizzyOperationalStatus;
  lastDrainAt: string | null;
  lastCompletedAt: string | null;
  /** Rows the lane drain can actually claim (isDrainEligibleTask). */
  claimableCount: number;
  oldestClaimableAt: string | null;
  checkedAt: string;
}

export function evaluateLizzyFeedHealth(facts: LizzyFeedFacts): LizzyFeedHealth {
  const nowMs = facts.now.getTime();
  const reasons: string[] = [];
  const age = (iso: string | null): number | null => {
    if (!iso) return null;
    const parsed = Date.parse(iso);
    return Number.isNaN(parsed) ? null : nowMs - parsed;
  };

  const drainAge = age(facts.lastDrainAt);
  if (drainAge === null || drainAge > LIZZY_DRAIN_HEARTBEAT_STALE_AFTER_MS) {
    reasons.push('LIZZY_DRAIN_HEARTBEAT_MISSING');
  }
  if (facts.claimableCount > 0) {
    const completedAge = age(facts.lastCompletedAt);
    if (completedAge === null || completedAge > LIZZY_FEED_STALE_AFTER_MS) {
      reasons.push('LIZZY_FEED_STALE_WITH_BACKLOG');
    }
    const oldestAge = age(facts.oldestClaimableAt);
    if (oldestAge !== null && oldestAge > LIZZY_FEED_STALE_AFTER_MS) {
      reasons.push('LIZZY_BACKLOG_STALE');
    }
  }

  const stale = reasons.length > 0;
  const completedAge = age(facts.lastCompletedAt);
  const operationalStatus: LizzyOperationalStatus = stale
    ? 'error'
    : completedAge !== null && completedAge <= LIZZY_FEED_STALE_AFTER_MS
      ? 'active'
      : 'idle';

  return {
    stale,
    reasons,
    operationalStatus,
    lastDrainAt: facts.lastDrainAt,
    lastCompletedAt: facts.lastCompletedAt,
    claimableCount: facts.claimableCount,
    oldestClaimableAt: facts.oldestClaimableAt,
    checkedAt: facts.now.toISOString(),
  };
}

type FeedDb = { from: (table: string) => any };

/**
 * Read the feed facts, evaluate them, persist the heartbeat on
 * LIZZY's ai_agents record, and (when stale with a backlog) raise
 * the daily admin notification. Returns the health verdict plus
 * whether the heartbeat was actually recorded — a missing ai_agents
 * row is reported, never papered over.
 */
export async function recordLizzyFeedHealth(
  db: FeedDb,
  now: Date = new Date(),
): Promise<LizzyFeedHealth & { recorded: boolean }> {
  const { data: agent, error: agentError } = await db
    .from('ai_agents')
    .select('id,metadata')
    .eq('slug', 'lizzy')
    .maybeSingle();
  if (agentError) throw new Error(`LIZZY_FEED_AGENT_READ_FAILED: ${agentError.message}`);

  const priorFeed = (agent?.metadata as Record<string, any> | null)?.lizzy_feed ?? null;

  // The watchdog judges the same rows the drain judges, by the same
  // predicate (Jan 1, 2027 cure — see the header note): fetch the
  // eligibility columns and keep only drain-eligible rows as her
  // claimable backlog. Rows in a claimable status that the drain may
  // not touch (Studio-bound, automatic-mode, approval-gated) are
  // counted separately as ineligible_waiting — visible in the
  // heartbeat, never charged to LIZZY as stranded work.
  const { data: waitingRows, error: claimableError } = await db
    .from('ai_tasks')
    .select('id,created_at,agent_type,status,tool_input,tool_output,dispatch_recovery,attempts,max_attempts,requires_approval,approval_status,studio_run_id,studio_run_step_id')
    .eq('agent_type', 'LIZZY')
    .in('status', [...LIZZY_CLAIMABLE_STATUSES])
    .order('created_at', { ascending: true })
    .limit(1000);
  if (claimableError) throw new Error(`LIZZY_FEED_BACKLOG_READ_FAILED: ${claimableError.message}`);
  const claimable = (waitingRows ?? []).filter((row: any) => isDrainEligibleTask(row, 'LIZZY'));
  const ineligibleWaiting = (waitingRows ?? []).length - claimable.length;

  const { data: completed, error: completedError } = await db
    .from('ai_tasks')
    .select('completed_at')
    .eq('agent_type', 'LIZZY')
    .eq('status', 'completed')
    .order('completed_at', { ascending: false })
    .limit(1);
  if (completedError) throw new Error(`LIZZY_FEED_COMPLETION_READ_FAILED: ${completedError.message}`);

  const health = evaluateLizzyFeedHealth({
    now,
    lastDrainAt: typeof priorFeed?.last_drain_at === 'string' ? priorFeed.last_drain_at : null,
    lastCompletedAt: completed?.[0]?.completed_at ?? null,
    claimableCount: claimable.length,
    oldestClaimableAt: claimable?.[0]?.created_at ?? null,
  });

  let recorded = false;
  if (agent) {
    const feed = {
      last_drain_at: now.toISOString(),
      last_completed_at: health.lastCompletedAt,
      claimable: health.claimableCount,
      ineligible_waiting: ineligibleWaiting,
      oldest_claimable_at: health.oldestClaimableAt,
      stale: health.stale,
      reasons: health.reasons,
      operational_status: health.operationalStatus,
      checked_at: health.checkedAt,
    };
    const { error: updateError } = await db
      .from('ai_agents')
      .update({
        metadata: { ...(agent.metadata ?? {}), lizzy_feed: feed },
        status: health.operationalStatus,
        updated_at: now.toISOString(),
      })
      .eq('id', agent.id);
    if (updateError) throw new Error(`LIZZY_FEED_HEARTBEAT_WRITE_FAILED: ${updateError.message}`);
    recorded = true;
    // Dead-table rewire: the derived status also lands as a
    // snapshot row in ai_agent_status (single writer:
    // lib/ai/lane-recording.ts; failure-isolated by construction).
    await recordAgentStatusSnapshot(db, {
      agentType: 'LIZZY',
      status: health.operationalStatus,
      activeTasks: health.claimableCount,
      metadata: {
        slug: 'lizzy',
        stale: health.stale,
        reasons: health.reasons,
        last_completed_at: health.lastCompletedAt,
        ineligible_waiting: ineligibleWaiting,
        checked_at: health.checkedAt,
        source: 'lizzy_feed_health',
      },
    });
  } else {
    logger.error('[LIZZY] feed health: no ai_agents row with slug=lizzy — heartbeat not recorded');
  }

  if (health.stale && health.claimableCount > 0) {
    const day = now.toISOString().slice(0, 10);
    const { error: notifyError } = await db.from('notifications').upsert(
      {
        type: 'lizzy_feed_stale',
        title: 'LIZZY feed is stale with work waiting',
        message:
          `LIZZY has ${health.claimableCount} claimable task(s) waiting and her feed health is stale (${health.reasons.join(', ')}). ` +
          `Last completion: ${health.lastCompletedAt ?? 'never'}. Check the ai-lanes-drain scheduler registration and her producer paths.`,
        metadata: { agent: 'LIZZY', role: 'LOGISTICS', day, reasons: health.reasons },
        idempotency_key: `lizzy-feed-stale:${day}`,
      },
      { onConflict: 'idempotency_key', ignoreDuplicates: true },
    );
    if (notifyError) logger.error('[LIZZY] failed to record feed-stale alarm', notifyError);
  }

  return { ...health, recorded };
}
