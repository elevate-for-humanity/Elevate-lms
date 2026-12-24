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
 */

import { logger } from '@/lib/logger';
import { LIZZY_CLAIMABLE_STATUSES } from './engine';

export const LIZZY_FEED_STALE_AFTER_MS = 24 * 60 * 60 * 1000;
export const LIZZY_DRAIN_HEARTBEAT_STALE_AFTER_MS = 30 * 60 * 1000;

export interface LizzyFeedFacts {
  now: Date;
  lastDrainAt: string | null;
  lastCompletedAt: string | null;
  claimableCount: number;
  oldestClaimableAt: string | null;
}

export interface LizzyFeedHealth {
  stale: boolean;
  reasons: string[];
  lastDrainAt: string | null;
  lastCompletedAt: string | null;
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

  return {
    stale: reasons.length > 0,
    reasons,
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

  const { data: claimable, error: claimableError } = await db
    .from('ai_tasks')
    .select('id,created_at')
    .eq('agent_type', 'LIZZY')
    .in('status', [...LIZZY_CLAIMABLE_STATUSES])
    .order('created_at', { ascending: true })
    .limit(1000);
  if (claimableError) throw new Error(`LIZZY_FEED_BACKLOG_READ_FAILED: ${claimableError.message}`);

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
    claimableCount: (claimable ?? []).length,
    oldestClaimableAt: claimable?.[0]?.created_at ?? null,
  });

  let recorded = false;
  if (agent) {
    const feed = {
      last_drain_at: now.toISOString(),
      last_completed_at: health.lastCompletedAt,
      claimable: health.claimableCount,
      oldest_claimable_at: health.oldestClaimableAt,
      stale: health.stale,
      reasons: health.reasons,
      checked_at: health.checkedAt,
    };
    const { error: updateError } = await db
      .from('ai_agents')
      .update({
        metadata: { ...(agent.metadata ?? {}), lizzy_feed: feed },
        status: health.stale ? 'error' : 'idle',
        updated_at: now.toISOString(),
      })
      .eq('id', agent.id);
    if (updateError) throw new Error(`LIZZY_FEED_HEARTBEAT_WRITE_FAILED: ${updateError.message}`);
    recorded = true;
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
