import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import {
  AI_LANE_AGENTS,
  createSupabaseLaneStore,
  drainLaneQueue,
} from '@/lib/ai/lizzy/engine';
import { applyLizzyRecovery } from '@/lib/ai/lizzy/recovery';
import { recordLizzyFeedHealth } from '@/lib/ai/lizzy/feed-health';
import { recordLaneFeedHealth } from '@/lib/ai/lanes/feed-health';
import { recordAllPersonaFeedHealth } from '@/lib/ai/personas/feed-health';
import { produceZoraComplianceTasks } from '@/lib/ai/zora-producer';
import { checkZoraSecret } from '@/lib/ai/zora-alarm';
import { drainStudioMediaAcquisition } from '@/lib/studio/media-acquisition/worker';
import { recoverParisCrewReviewTasks, reapOrphanedParisCrewTasks } from '@/lib/ai/runtime/crew-review';
import { AI_LANES_DRAIN_BUDGET_MS } from '@/lib/ai/deadline-chain';
import { runWithOwnedModelPool } from '@/lib/ai/providers/owned-model-config.mjs';

export const runtime = 'nodejs';
// 900s is the drain chain's tick budget (lib/ai/deadline-chain.ts):
// a queue-worker window, deliberately NOT the 300s long-job value —
// the deadline sync only rewrites 'aligned' manifest entries and this
// route is recorded 'background' there so the literal survives.
export const maxDuration = 900;
export const dynamic = 'force-dynamic';

/**
 * AI lanes drain — every 5 minutes via cron-scheduler queue-processors
 * (the registration is in .github/workflows/cron-scheduler.yml; the
 * Dec 14–23 gap was this route existing with NO scheduler calling
 * it). Before this, LIZZY drained 10/day inside the daily autopilot
 * and ELLIE/ZORA ai_tasks had no consumer at all. Now each lane
 * drains executing as itself: ELLIE=learner/course support,
 * ELLIS=infrastructure/database (added Jan 1, 2027 with his lane),
 * LIZZY=operations (25/tick, so the 13-row pre-Dec 14 backlog clears
 * in one sweep), ZORA=scoped compliance actions (10/tick).
 * PARIS queued work stays with the gated repair lane.
 * ZORA's producer runs first in the same tick, so compliance work
 * created from real platform sources is consumed by the drain below
 * it — producer -> drain -> verdict in the compliance ledger.
 * LIZZY recovery disposition runs in the 08:00 UTC window (or
 * ?recovery=1). ZORA secret absence alarms here every tick. LIZZY's
 * feed heartbeat + staleness verdict is recorded every tick.
 */
async function handleDrain(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  // The hosting contract for crew reviews (lib/ai/deadline-chain.ts):
  // the lane engine claims a crew review only while this tick's
  // remaining budget covers the review's full provider window plus
  // the finish margin, so a hosted review always outlives its host.
  const hostDeadlineAt = Date.now() + AI_LANES_DRAIN_BUDGET_MS;
  const db = await requireAdminClient();
  if (!db) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  try {
    let zoraProducer: unknown = null;
    try {
      zoraProducer = await produceZoraComplianceTasks(db);
    } catch (error) {
      // A producer failure must not strand the lanes; it is reported
      // in the response and the next tick retries the scan.
      logger.error('[ai-lanes-drain] ZORA producer failed', error);
      zoraProducer = { error: error instanceof Error ? error.message : 'zora_producer_failed' };
    }
    let crewRecovery: unknown;
    try { crewRecovery = await recoverParisCrewReviewTasks(db); }
    catch (error) {
      logger.error('[ai-lanes-drain] crew recovery failed', error);
      crewRecovery = { error: 'PARIS_CREW_RECOVERY_FAILED' };
    }
    // Orphan rescue (owner ruling, Dec 27, 2026): a crew piece whose
    // execution context died mid-review sits `running` past the stale
    // bound with no check-in; the reaper returns it to `queued` BEFORE
    // the lane drains below, so the same tick can claim and re-execute
    // it. Work is rescued and finished, never written off, never left
    // hanging.
    let crewOrphanReap: unknown;
    try { crewOrphanReap = await reapOrphanedParisCrewTasks(db); }
    catch (error) {
      logger.error('[ai-lanes-drain] crew orphan reap failed', error);
      crewOrphanReap = { error: 'PARIS_CREW_ORPHAN_REAP_FAILED' };
    }
    // Lane tasks execute under their owner's roles (profiles.role + roles),
    // exactly as /api/paris/execute passes the actor's effectiveRoles.
    // Crew pieces are filed by the repair's actor; running them role-less
    // made the tool executor refuse every role-gated tool.
    const resolveActorRoles = async (task: { requested_by?: string | null; user_id?: string | null }) => {
      const ownerId = task.requested_by ?? task.user_id;
      if (!ownerId) return [] as string[];
      const { data } = await db.from('profiles').select('role, roles').eq('id', ownerId).maybeSingle();
      const roles = new Set<string>();
      if (typeof data?.role === 'string' && data.role) roles.add(data.role);
      if (Array.isArray(data?.roles)) {
        for (const r of data.roles) if (typeof r === 'string' && r) roles.add(r);
      }
      return [...roles];
    };
    // The three lanes drain CONCURRENTLY (Dec 27, 2026): sequentially,
    // ZORA — last in the order — started its reviews minutes into the
    // tick, after ELLIE and LIZZY had consumed the window and the CPU
    // worker's slots, and systematically starved (one completion in a
    // full day of crew runs). The lanes are independent queues; the
    // only shared resource is the owned model, whose contention the
    // provider now absorbs (GPU preference + 429 slot retry). Each
    // lane keeps its own per-tick limit.
    const lanes: Record<string, unknown> = {};
    const laneSummaries = await Promise.all(
      AI_LANE_AGENTS.map(async (agent) => {
        const limit = agent === 'LIZZY' ? 25 : 10;
        const summary = await drainLaneQueue(
          createSupabaseLaneStore(db, agent),
          { resolveActorRoles, hostDeadlineAt },
          limit,
          agent,
        );
        return [agent, summary] as const;
      }),
    );
    for (const [agent, summary] of laneSummaries) {
      lanes[agent] = {
        claimed: summary.claimed,
        completed: summary.completed,
        failed: summary.failed,
        blocked: summary.blocked,
        awaitingApproval: summary.awaitingApproval,
        stillRunning: summary.stillRunning,
      };
    }
    const now = new Date();
    const recoveryDue =
      request.nextUrl.searchParams.get('recovery') === '1' ||
      (now.getUTCHours() === 8 && now.getUTCMinutes() < 5);
    const recovery = recoveryDue
      ? await applyLizzyRecovery(createSupabaseLaneStore(db, 'LIZZY'), { now })
      : null;
    const zora = await checkZoraSecret(db as never, now);
    const feed = await recordLizzyFeedHealth(db, now).catch((error) => {
      logger.error('[ai-lanes-drain] LIZZY feed health recording failed', error);
      return null;
    });
    // ELLIE + ZORA lane feed health (Jan 1, 2027): the same derived
    // status + heartbeat LIZZY and PARIS already record, for the two
    // lanes that had no watchdog — a recording failure parks as null,
    // never strands the drains.
    const ellieFeed = await recordLaneFeedHealth(db, 'ELLIE', now).catch((error) => {
      logger.error('[ai-lanes-drain] ELLIE feed health recording failed', error);
      return null;
    });
    // ELLIS lane feed health (Jan 1, 2027): his lane drains above
    // via AI_LANE_AGENTS from the day it was built, and his
    // watchdog starts with the lane — same isolation.
    const ellisFeed = await recordLaneFeedHealth(db, 'ELLIS', now).catch((error) => {
      logger.error('[ai-lanes-drain] ELLIS feed health recording failed', error);
      return null;
    });
    const zoraFeed = await recordLaneFeedHealth(db, 'ZORA', now).catch((error) => {
      logger.error('[ai-lanes-drain] ZORA feed health recording failed', error);
      return null;
    });
    // Builder-persona feed health (Jan 2, 2027, Crew 3 item 2): the
    // ten Dev Studio builder personas get the same derived status +
    // heartbeat from their own ai_tasks.agent_id evidence. Per-persona
    // failures are isolated inside the module; the loop itself parks
    // as null here, never strands the drains.
    const personaFeeds = await recordAllPersonaFeedHealth(db, now).catch((error) => {
      logger.error('[ai-lanes-drain] builder-persona feed health recording failed', error);
      return null;
    });
    // Server-side media acquisition: claims planning scene-gap studio_runs
    // and sources licensed assets (Pexels API, then the held Envato
    // session) so media runs never sit waiting on a browser session.
    // Isolated in its own try/catch: a media failure must never break the
    // lane drains, and it parks as a named result instead of throwing.
    let media: Record<string, unknown>;
    try {
      const drained = await drainStudioMediaAcquisition(db as never, { limit: 3 });
      media = {
        claimed: drained.claimed,
        sessionMaintenance: drained.sessionMaintenance,
        runs: drained.summaries.map((summary) => ({
          runId: summary.runId,
          acquired: summary.acquired,
          attached: summary.attached,
          browserChannelRequired: summary.browserChannelRequired,
        })),
      };
    } catch (error) {
      logger.error('[ai-lanes-drain] media acquisition stage failed', error);
      media = { error: error instanceof Error ? error.message : 'media acquisition failed' };
    }
    return NextResponse.json({ success: true, lanes, crewRecovery, crewOrphanReap, zoraProducer, recovery, zora, feed, ellieFeed, ellisFeed, zoraFeed, personaFeeds, media });
  } catch (error) {
    logger.error('[ai-lanes-drain] failed', error);
    return NextResponse.json({ error: 'AI lanes drain failed' }, { status: 500 });
  }
}

// Engine separation (Dec 29, 2026): the crew lanes drain on the
// HOUSE pool — their inference resolves to the house's own seats for
// the whole tick, never shared with customer load.
async function handle(request: NextRequest) {
  return runWithOwnedModelPool('house', () => handleDrain(request));
}

export const GET = handle;
export const POST = handle;
