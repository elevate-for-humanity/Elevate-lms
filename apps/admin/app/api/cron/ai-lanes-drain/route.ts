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
import { produceZoraComplianceTasks } from '@/lib/ai/zora-producer';
import { checkZoraSecret } from '@/lib/ai/zora-alarm';
import { drainStudioMediaAcquisition } from '@/lib/studio/media-acquisition/worker';
import { recoverParisCrewReviewTasks, reapOrphanedParisCrewTasks } from '@/lib/ai/runtime/crew-review';

export const runtime = 'nodejs';
export const maxDuration = 300;
export const dynamic = 'force-dynamic';

/**
 * AI lanes drain — every 5 minutes via cron-scheduler queue-processors
 * (the registration is in .github/workflows/cron-scheduler.yml; the
 * Dec 14–23 gap was this route existing with NO scheduler calling
 * it). Before this, LIZZY drained 10/day inside the daily autopilot
 * and ELLIE/ZORA ai_tasks had no consumer at all. Now each lane
 * drains executing as itself: ELLIE=learner/course support,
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
async function handle(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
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
    const lanes: Record<string, unknown> = {};
    for (const agent of AI_LANE_AGENTS) {
      const limit = agent === 'LIZZY' ? 25 : 10;
      const summary = await drainLaneQueue(createSupabaseLaneStore(db, agent), { resolveActorRoles }, limit, agent);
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
    return NextResponse.json({ success: true, lanes, crewRecovery, crewOrphanReap, zoraProducer, recovery, zora, feed, media });
  } catch (error) {
    logger.error('[ai-lanes-drain] failed', error);
    return NextResponse.json({ error: 'AI lanes drain failed' }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
