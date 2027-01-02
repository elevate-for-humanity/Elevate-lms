/**
 * lib/ai/lanes/feed-health.ts
 *
 * Lane feed health for ELLIE, ELLIS and ZORA (owner cure, Jan 1,
 * 2027 — unified engineering team spec; ELLIS added the same day
 * when his lane was built).
 *
 * The defect this closes: ELLIE and ZORA drain real work on the
 * 5-minute sweep (ZORA completed a task at 13:55Z on Jan 1, 2027
 * while her registry record read 'idle'), but unlike LIZZY and
 * PARIS they had NO feed-health watchdog at all — nothing derived
 * their ai_agents status from execution evidence, nothing recorded
 * a heartbeat, and a lane stop would have been silent in exactly
 * the way LIZZY's Dec 14, 2026 stop was silent for nine days. The
 * registry could only ever show the static 'idle' it was seeded
 * with, for agents demonstrably working.
 *
 * This module mirrors the LIZZY pattern (lib/ai/lizzy/feed-health.ts)
 * generalized across the lane agents:
 *
 *   - Every drain records a feed heartbeat on the agent's own
 *     ai_agents record (metadata.<slug>_feed): when the watchdog
 *     last ran, when a task last completed, how much DRAIN-ELIGIBLE
 *     work is waiting (the engine's single eligibility predicate,
 *     isDrainEligibleTask — the same definition the drain claims
 *     by, so a watchdog can never charge a lane with work its
 *     drain is forbidden to touch), how much ineligible work is
 *     waiting (visible, never counted as backlog), and the age of
 *     the oldest eligible row.
 *   - The status written to ai_agents is DERIVED from that
 *     evidence: 'error' when stale, 'active' when a task completed
 *     inside the staleness window, otherwise 'idle' standby. It is
 *     never a two-state error/idle label (the pre-cure PARIS/LIZZY
 *     contract the Jan 1, 2027 audit found verbatim in both of
 *     their engines).
 *   - A stale verdict with an eligible backlog raises one durable
 *     admin notification per day (idempotent, the LIZZY/ZORA alarm
 *     pattern).
 *
 * Stale means any of (same thresholds as LIZZY's evaluator):
 *   - no drain heartbeat within LANE_DRAIN_HEARTBEAT_STALE_AFTER_MS
 *     (30 min) — the sweeper itself has stopped;
 *   - eligible work is waiting and nothing has completed within
 *     LANE_FEED_STALE_AFTER_MS (24h);
 *   - the oldest eligible row has waited longer than
 *     LANE_FEED_STALE_AFTER_MS — the backlog itself is stranded.
 */

import { logger } from '@/lib/logger';
import {
  LIZZY_CLAIMABLE_STATUSES,
  isDrainEligibleTask,
  type AiLaneAgent,
} from '@/lib/ai/lizzy/engine';
import { recordAgentStatusSnapshot } from '@/lib/ai/lane-recording';

export const LANE_FEED_STALE_AFTER_MS = 24 * 60 * 60 * 1000;
export const LANE_DRAIN_HEARTBEAT_STALE_AFTER_MS = 30 * 60 * 1000;

/** The lanes this watchdog serves. LIZZY keeps her original module
 * (lib/ai/lizzy/feed-health.ts); PARIS has the repair-tick watchdog
 * (lib/ai/paris/feed-health.ts). */
export type LaneFeedAgent = Exclude<AiLaneAgent, 'LIZZY'>;

export interface LaneFeedFacts {
  now: Date;
  lastDrainAt: string | null;
  lastCompletedAt: string | null;
  claimableCount: number;
  oldestClaimableAt: string | null;
}

export type LaneOperationalStatus = 'active' | 'idle' | 'error';

export interface LaneFeedHealth {
  stale: boolean;
  reasons: string[];
  operationalStatus: LaneOperationalStatus;
  lastDrainAt: string | null;
  lastCompletedAt: string | null;
  claimableCount: number;
  oldestClaimableAt: string | null;
  checkedAt: string;
}

export function evaluateLaneFeedHealth(agent: LaneFeedAgent, facts: LaneFeedFacts): LaneFeedHealth {
  const nowMs = facts.now.getTime();
  const reasons: string[] = [];
  const age = (iso: string | null): number | null => {
    if (!iso) return null;
    const parsed = Date.parse(iso);
    return Number.isNaN(parsed) ? null : nowMs - parsed;
  };

  const drainAge = age(facts.lastDrainAt);
  if (drainAge === null || drainAge > LANE_DRAIN_HEARTBEAT_STALE_AFTER_MS) {
    reasons.push(`${agent}_DRAIN_HEARTBEAT_MISSING`);
  }
  if (facts.claimableCount > 0) {
    const completedAge = age(facts.lastCompletedAt);
    if (completedAge === null || completedAge > LANE_FEED_STALE_AFTER_MS) {
      reasons.push(`${agent}_FEED_STALE_WITH_BACKLOG`);
    }
    const oldestAge = age(facts.oldestClaimableAt);
    if (oldestAge !== null && oldestAge > LANE_FEED_STALE_AFTER_MS) {
      reasons.push(`${agent}_BACKLOG_STALE`);
    }
  }

  const stale = reasons.length > 0;
  const completedAge = age(facts.lastCompletedAt);
  const operationalStatus: LaneOperationalStatus = stale
    ? 'error'
    : completedAge !== null && completedAge <= LANE_FEED_STALE_AFTER_MS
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
 * Read the lane's feed facts, evaluate them, persist the heartbeat
 * on the agent's ai_agents record, and (when stale with an eligible
 * backlog) raise the daily admin notification. A missing ai_agents
 * row is reported as recorded:false, never papered over.
 */
export async function recordLaneFeedHealth(
  db: FeedDb,
  agent: LaneFeedAgent,
  now: Date = new Date(),
): Promise<LaneFeedHealth & { recorded: boolean }> {
  const slug = agent.toLowerCase();
  const feedKey = `${slug}_feed`;

  const { data: agentRow, error: agentError } = await db
    .from('ai_agents')
    .select('id,metadata')
    .eq('slug', slug)
    .maybeSingle();
  if (agentError) throw new Error(`${agent}_FEED_AGENT_READ_FAILED: ${agentError.message}`);

  const priorFeed = (agentRow?.metadata as Record<string, any> | null)?.[feedKey] ?? null;

  const { data: waitingRows, error: claimableError } = await db
    .from('ai_tasks')
    .select('id,created_at,agent_type,status,tool_input,tool_output,dispatch_recovery,attempts,max_attempts,requires_approval,approval_status,studio_run_id,studio_run_step_id')
    .eq('agent_type', agent)
    .in('status', [...LIZZY_CLAIMABLE_STATUSES])
    .order('created_at', { ascending: true })
    .limit(1000);
  if (claimableError) throw new Error(`${agent}_FEED_BACKLOG_READ_FAILED: ${claimableError.message}`);
  const claimable = (waitingRows ?? []).filter((row: any) => isDrainEligibleTask(row, agent));
  const ineligibleWaiting = (waitingRows ?? []).length - claimable.length;

  const { data: completed, error: completedError } = await db
    .from('ai_tasks')
    .select('completed_at')
    .eq('agent_type', agent)
    .eq('status', 'completed')
    .order('completed_at', { ascending: false })
    .limit(1);
  if (completedError) throw new Error(`${agent}_FEED_COMPLETION_READ_FAILED: ${completedError.message}`);

  const health = evaluateLaneFeedHealth(agent, {
    now,
    lastDrainAt: typeof priorFeed?.last_drain_at === 'string' ? priorFeed.last_drain_at : null,
    lastCompletedAt: completed?.[0]?.completed_at ?? null,
    claimableCount: claimable.length,
    oldestClaimableAt: claimable?.[0]?.created_at ?? null,
  });

  let recorded = false;
  if (agentRow) {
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
        metadata: { ...(agentRow.metadata ?? {}), [feedKey]: feed },
        status: health.operationalStatus,
        updated_at: now.toISOString(),
      })
      .eq('id', agentRow.id);
    if (updateError) throw new Error(`${agent}_FEED_HEARTBEAT_WRITE_FAILED: ${updateError.message}`);
    recorded = true;
    // Dead-table rewire: every derived status also lands as a
    // snapshot row in ai_agent_status (lib/ai/lane-recording.ts is
    // the table's single writer). The writer is failure-isolated,
    // so a snapshot failure never strands the watchdog or the
    // drains behind it.
    await recordAgentStatusSnapshot(db, {
      agentType: agent,
      status: health.operationalStatus,
      activeTasks: health.claimableCount,
      metadata: {
        slug,
        stale: health.stale,
        reasons: health.reasons,
        last_completed_at: health.lastCompletedAt,
        ineligible_waiting: ineligibleWaiting,
        checked_at: health.checkedAt,
        source: 'lane_feed_health',
      },
    });
  } else {
    logger.error(`[${agent}] feed health: no ai_agents row with slug=${slug} — heartbeat not recorded`);
  }

  if (health.stale && health.claimableCount > 0) {
    const day = now.toISOString().slice(0, 10);
    const { error: notifyError } = await db.from('notifications').upsert(
      {
        // notifications.type is a closed vocabulary (check constraint:
        // info/success/warning/error/alert/...). The alarm kind rides in
        // metadata.kind; 'alert' is the type this table accepts.
        type: 'alert',
        title: `${agent} feed is stale with work waiting`,
        message:
          `${agent} has ${health.claimableCount} drain-eligible task(s) waiting and its feed health is stale (${health.reasons.join(', ')}). ` +
          `Last completion: ${health.lastCompletedAt ?? 'never'}. Check the ai-lanes-drain scheduler registration and the lane's producer paths.`,
        metadata: { kind: `${slug}_feed_stale`, agent, day, reasons: health.reasons },
        idempotency_key: `${slug}-feed-stale:${day}`,
      },
      { onConflict: 'idempotency_key', ignoreDuplicates: true },
    );
    if (notifyError) logger.error(`[${agent}] failed to record feed-stale alarm`, notifyError);
  }

  return { ...health, recorded };
}
