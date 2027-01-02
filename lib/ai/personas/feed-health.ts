/**
 * lib/ai/personas/feed-health.ts
 *
 * Builder-persona feed health (owner cure, Jan 1–2, 2027 — unified
 * engineering team spec, Crew 3 item 2).
 *
 * The defect this closes: the ten Dev Studio builder personas
 * (ai-architect, ai-developer, ai-qa-tester, …) execute real work —
 * ai_tasks rows carry their ai_agents id in `agent_id` (ai-developer
 * alone holds 319 tasks, last completed Dec 29, 2026) — but unlike
 * the named lanes (LIZZY / PARIS / ELLIE / ELLIS / ZORA) they had NO
 * feed-health watchdog at all. Nothing derived their ai_agents
 * status from execution evidence, nothing recorded a heartbeat, and
 * every persona's registry record could only ever show the static
 * 'idle' it was seeded with — including a persona that had not
 * completed work in days. A persona stop would have been silent in
 * exactly the way LIZZY's Dec 14, 2026 stop was silent for nine days.
 *
 * This module mirrors the lane pattern (lib/ai/lanes/feed-health.ts)
 * with the facts keyed the way persona work is actually recorded:
 *
 *   - Facts come from ai_tasks.agent_id (the persona's ai_agents
 *     row id), not agent_type — personas are identities, not lanes.
 *   - Every recording writes a feed heartbeat on the persona's own
 *     ai_agents record (metadata.<slug>_feed) and DERIVES the
 *     ai_agents status from the evidence: 'error' when stale,
 *     'active' when a task completed inside the staleness window,
 *     otherwise 'idle' standby — never the static seed value again.
 *   - Personas have no drain-eligibility predicate (no lane drain
 *     claims their work), so "claimable" here is simply work in a
 *     waiting status assigned to the persona — the backlog signal is
 *     the waiting work itself.
 *   - This module writes ONLY ai_agents.status + metadata. The
 *     three rewired record tables (agent_task_assignments,
 *     agent_activities, ai_agent_status) have a single writer —
 *     lib/ai/lane-recording.ts — and persona feeds deliberately do
 *     not write them.
 *   - A stale verdict with waiting work raises one durable admin
 *     notification per day (idempotent, the lane alarm pattern).
 *
 * Thresholds are the lane thresholds, imported from the lane module
 * so the whole team shares one definition of stale: a 24h feed
 * window (LANE_FEED_STALE_AFTER_MS) and a 30-minute drain-heartbeat
 * window (LANE_DRAIN_HEARTBEAT_STALE_AFTER_MS).
 */

import { logger } from '@/lib/logger';
import {
  LANE_DRAIN_HEARTBEAT_STALE_AFTER_MS,
  LANE_FEED_STALE_AFTER_MS,
} from '@/lib/ai/lanes/feed-health';
import { LIZZY_CLAIMABLE_STATUSES } from '@/lib/ai/lizzy/engine';

export const PERSONA_FEED_STALE_AFTER_MS = LANE_FEED_STALE_AFTER_MS;
export const PERSONA_DRAIN_HEARTBEAT_STALE_AFTER_MS = LANE_DRAIN_HEARTBEAT_STALE_AFTER_MS;

/** The builder personas this watchdog serves — the Dev Studio
 * builder-persona census on ai_agents (Jan 2, 2027). The named
 * lanes are NOT personas: LIZZY/PARIS keep their original modules
 * and ELLIE/ELLIS/ZORA are served by lib/ai/lanes/feed-health.ts. */
export const BUILDER_PERSONA_SLUGS = [
  'ai-architect',
  'ai-business-operations-manager',
  'ai-compliance-assistant',
  'ai-debugger',
  'ai-developer',
  'ai-devops-engineer',
  'ai-lms-builder',
  'ai-qa-tester',
  'ai-website-manager',
  'ai-workflow-builder',
] as const;

export type BuilderPersonaSlug = (typeof BUILDER_PERSONA_SLUGS)[number];

export interface PersonaFeedFacts {
  now: Date;
  lastDrainAt: string | null;
  lastCompletedAt: string | null;
  claimableCount: number;
  oldestClaimableAt: string | null;
}

export type PersonaOperationalStatus = 'active' | 'idle' | 'error';

export interface PersonaFeedHealth {
  stale: boolean;
  reasons: string[];
  operationalStatus: PersonaOperationalStatus;
  lastDrainAt: string | null;
  lastCompletedAt: string | null;
  claimableCount: number;
  oldestClaimableAt: string | null;
  checkedAt: string;
}

function reasonPrefix(slug: string): string {
  return slug.toUpperCase().replace(/-/g, '_');
}

export function evaluatePersonaFeedHealth(
  slug: BuilderPersonaSlug,
  facts: PersonaFeedFacts,
): PersonaFeedHealth {
  const prefix = reasonPrefix(slug);
  const nowMs = facts.now.getTime();
  const reasons: string[] = [];
  const age = (iso: string | null): number | null => {
    if (!iso) return null;
    const parsed = Date.parse(iso);
    return Number.isNaN(parsed) ? null : nowMs - parsed;
  };

  const drainAge = age(facts.lastDrainAt);
  if (drainAge === null || drainAge > PERSONA_DRAIN_HEARTBEAT_STALE_AFTER_MS) {
    reasons.push(`${prefix}_DRAIN_HEARTBEAT_MISSING`);
  }
  if (facts.claimableCount > 0) {
    const completedAge = age(facts.lastCompletedAt);
    if (completedAge === null || completedAge > PERSONA_FEED_STALE_AFTER_MS) {
      reasons.push(`${prefix}_FEED_STALE_WITH_BACKLOG`);
    }
    const oldestAge = age(facts.oldestClaimableAt);
    if (oldestAge !== null && oldestAge > PERSONA_FEED_STALE_AFTER_MS) {
      reasons.push(`${prefix}_BACKLOG_STALE`);
    }
  }

  const stale = reasons.length > 0;
  const completedAge = age(facts.lastCompletedAt);
  const operationalStatus: PersonaOperationalStatus = stale
    ? 'error'
    : completedAge !== null && completedAge <= PERSONA_FEED_STALE_AFTER_MS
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
 * Read one persona's feed facts (keyed on ai_tasks.agent_id),
 * evaluate them, persist the heartbeat + derived status on the
 * persona's ai_agents record, and (when stale with work waiting)
 * raise the daily admin notification. A missing ai_agents row is
 * reported as recorded:false, never papered over.
 */
export async function recordPersonaFeedHealth(
  db: FeedDb,
  slug: BuilderPersonaSlug,
  now: Date = new Date(),
): Promise<PersonaFeedHealth & { recorded: boolean }> {
  const feedKey = `${slug}_feed`;

  const { data: agentRow, error: agentError } = await db
    .from('ai_agents')
    .select('id,metadata')
    .eq('slug', slug)
    .maybeSingle();
  if (agentError) throw new Error(`${reasonPrefix(slug)}_FEED_AGENT_READ_FAILED: ${agentError.message}`);

  const priorFeed = (agentRow?.metadata as Record<string, any> | null)?.[feedKey] ?? null;

  let waitingRows: any[] = [];
  let lastCompletedAt: string | null = null;
  if (agentRow) {
    const { data: waiting, error: claimableError } = await db
      .from('ai_tasks')
      .select('id,created_at')
      .eq('agent_id', agentRow.id)
      .in('status', [...LIZZY_CLAIMABLE_STATUSES])
      .order('created_at', { ascending: true })
      .limit(1000);
    if (claimableError) throw new Error(`${reasonPrefix(slug)}_FEED_BACKLOG_READ_FAILED: ${claimableError.message}`);
    waitingRows = waiting ?? [];

    const { data: completed, error: completedError } = await db
      .from('ai_tasks')
      .select('completed_at')
      .eq('agent_id', agentRow.id)
      .eq('status', 'completed')
      .order('completed_at', { ascending: false })
      .limit(1);
    if (completedError) throw new Error(`${reasonPrefix(slug)}_FEED_COMPLETION_READ_FAILED: ${completedError.message}`);
    lastCompletedAt = completed?.[0]?.completed_at ?? null;
  }

  const health = evaluatePersonaFeedHealth(slug, {
    now,
    lastDrainAt: typeof priorFeed?.last_drain_at === 'string' ? priorFeed.last_drain_at : null,
    lastCompletedAt,
    claimableCount: waitingRows.length,
    oldestClaimableAt: waitingRows?.[0]?.created_at ?? null,
  });

  let recorded = false;
  if (agentRow) {
    const feed = {
      last_drain_at: now.toISOString(),
      last_completed_at: health.lastCompletedAt,
      claimable: health.claimableCount,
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
    if (updateError) throw new Error(`${reasonPrefix(slug)}_FEED_HEARTBEAT_WRITE_FAILED: ${updateError.message}`);
    recorded = true;
  } else {
    logger.error(`[${slug}] persona feed health: no ai_agents row with slug=${slug} — heartbeat not recorded`);
  }

  if (health.stale && health.claimableCount > 0) {
    const day = now.toISOString().slice(0, 10);
    const { error: notifyError } = await db.from('notifications').upsert(
      {
        // notifications.type is a closed vocabulary (check constraint:
        // info/success/warning/error/alert/...). The alarm kind rides in
        // metadata.kind; 'alert' is the type this table accepts.
        type: 'alert',
        title: `${slug} feed is stale with work waiting`,
        message:
          `${slug} has ${health.claimableCount} waiting task(s) and its feed health is stale (${health.reasons.join(', ')}). ` +
          `Last completion: ${health.lastCompletedAt ?? 'never'}. Check the ai-lanes-drain scheduler registration and the persona's producer paths.`,
        metadata: { kind: `${slug}_feed_stale`, agent: slug, day, reasons: health.reasons },
        idempotency_key: `${slug}-feed-stale:${day}`,
      },
      { onConflict: 'idempotency_key', ignoreDuplicates: true },
    );
    if (notifyError) logger.error(`[${slug}] failed to record persona feed-stale alarm`, notifyError);
  }

  return { ...health, recorded };
}

/**
 * Record every builder persona's feed health with per-persona
 * failure isolation: one persona's failure parks as null in the
 * result map and never strands the others or the drains behind
 * them. A missing heartbeat on the next cycle is itself the
 * staleness signal.
 */
export async function recordAllPersonaFeedHealth(
  db: FeedDb,
  now: Date = new Date(),
): Promise<Record<BuilderPersonaSlug, (PersonaFeedHealth & { recorded: boolean }) | null>> {
  const out = {} as Record<BuilderPersonaSlug, (PersonaFeedHealth & { recorded: boolean }) | null>;
  for (const slug of BUILDER_PERSONA_SLUGS) {
    try {
      out[slug] = await recordPersonaFeedHealth(db, slug, now);
    } catch (error) {
      logger.error(`[${slug}] persona feed health recording failed`, error);
      out[slug] = null;
    }
  }
  return out;
}
