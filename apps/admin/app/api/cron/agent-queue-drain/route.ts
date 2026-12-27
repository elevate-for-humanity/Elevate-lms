import { NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { runAgentQueueDrain } from '@/lib/autopilot/agent-queue-drain';
import { logger } from '@/lib/logger';
import { withRuntime } from '@/lib/api/withRuntime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Agent queue drain — the HTTP entry to the ai_tasks queue drains
 * (Lizzy's production queue, the ELLIE and ZORA lane queues, the
 * unified four-agent surface, stale Studio recovery). The queue is
 * event-driven: task inserts fire the drain immediately (in-process
 * via lib/autopilot/agent-queue-trigger.ts, and from the database
 * via the ai_tasks insert trigger in migration 20261213180000,
 * widened to every lane by 20261223070000, which calls this route
 * through pg_net). This route is also the manual fire-anytime
 * trigger (cron-scheduler workflow_dispatch job 'agent-queue-drain').
 * AND it is back on a schedule (Dec 23, 2026, Elizabeth's order):
 * the cron scheduler's every-5-minutes queue-processors job sweeps
 * this route as a clock backstop — the insert-only design shipped
 * Dec 14 left LIZZY silent for nine days when no producer inserted
 * work, so events wake the drain fast and the clock guarantees it
 * is never the only thing standing between a queue and its engine.
 */
async function _GET(request: Request) {
  const authHeader = request.headers.get('authorization');
  const cronSecret = process.env.CRON_SECRET;

  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const db = await requireAdminClient();
  // Hosting contract (lib/ai/deadline-chain.ts): this route's 60s
  // window can never host a crew review (provider window 210s+ plus
  // the finish margin), so it declares a deadline already inside the
  // requirement — crew pieces stay queued, unattempted, for the
  // ai-lanes-drain tick that can host them, while every non-crew lane
  // task and the unified surface drain here exactly as before.
  const result = await runAgentQueueDrain(db, {}, { hostDeadlineAt: Date.now() + 50_000 });
  logger.info('[cron] agent-queue-drain', {
    lizzyClaimed: result.lizzy?.claimed ?? null,
    unifiedClaimed: result.unified?.claimed ?? null,
    unifiedCompleted: result.unified?.completed ?? null,
    staleRecovered: result.staleRecovered,
    // Studio stages are serialized too (Dec 25, 2026): for months the
    // step drain's outcomes were computed and then dropped, so a
    // silently stalled studio queue looked identical to a healthy
    // empty one in every sweep log.
    studioStepsExamined: result.studioSteps?.runsExamined ?? null,
    studioOutcomes: result.studioSteps?.outcomes.map((outcome) => outcome.outcome) ?? null,
    errors: result.errors,
  });

  const success = result.errors.length === 0 && result.lizzy != null && result.unified != null &&
    !result.lizzy.failed && !result.lizzy.blocked && !result.unified.failed && !result.unified.incomplete;
  return NextResponse.json({
    success,
    lizzy: result.lizzy,
    ellie: result.ellie ?? null,
    zora: result.zora ?? null,
    unified: result.unified,
    staleRecovered: result.staleRecovered,
    studioDisposition: result.studioDisposition ?? null,
    studioSteps: result.studioSteps ?? null,
    feed: result.feed ?? null,
    errors: result.errors,
    timestamp: new Date().toISOString(),
  }, { status: success ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}

export const GET = withRuntime(_GET);
