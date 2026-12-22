import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import {
  AI_LANE_AGENTS,
  createSupabaseLaneStore,
  drainLaneQueue,
} from '@/lib/ai/lizzy/engine';
import { applyLizzyRecovery } from '@/lib/ai/lizzy/recovery';
import { checkZoraSecret } from '@/lib/ai/zora-alarm';

export const runtime = 'nodejs';
export const maxDuration = 300;
export const dynamic = 'force-dynamic';

/**
 * AI lanes drain — every 5 minutes via cron-scheduler queue-processors.
 * Before this, LIZZY drained 10/day inside the daily autopilot and
 * ELLIE/ZORA ai_tasks had no consumer at all. Now each lane drains up
 * to 10/tick (~2,880/day ceiling per lane) executing as itself:
 * ELLIE=learner/course support, LIZZY=operations, ZORA=scoped compliance actions.
 * PARIS queued work stays with the gated repair lane.
 * LIZZY recovery disposition runs in the 08:00 UTC window (or
 * ?recovery=1). ZORA secret absence alarms here every tick.
 */
async function handle(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const db = await requireAdminClient();
  if (!db) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  try {
    const lanes: Record<string, unknown> = {};
    for (const agent of AI_LANE_AGENTS) {
      const summary = await drainLaneQueue(createSupabaseLaneStore(db, agent), {}, 10, agent);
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
    return NextResponse.json({ success: true, lanes, recovery, zora });
  } catch (error) {
    logger.error('[ai-lanes-drain] failed', error);
    return NextResponse.json({ error: 'AI lanes drain failed' }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
