import { NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { runAgentQueueDrain } from '@/lib/autopilot/agent-queue-drain';
import { logger } from '@/lib/logger';
import { withRuntime } from '@/lib/api/withRuntime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Agent queue drain — the every-5-minutes trigger for the ai_tasks
 * queue drains (Lizzy's production queue, the unified four-agent
 * surface, stale Studio recovery). Called by the GitHub cron
 * scheduler's queue-processors job, on the same cadence as every
 * other queue processor. The daily platform autopilot tick runs the
 * same runner as a backstop; this route exists so queued agent work
 * is claimed in minutes instead of waiting for the daily tick (the
 * Dec 13, 2026 engines proof failure: a queued UNIFIED row was never
 * claimed because the daily tick was its only trigger).
 */
async function _GET(request: Request) {
  const authHeader = request.headers.get('authorization');
  const cronSecret = process.env.CRON_SECRET;

  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const db = await requireAdminClient();
  const result = await runAgentQueueDrain(db);
  logger.info('[cron] agent-queue-drain', {
    lizzyClaimed: result.lizzy?.claimed ?? null,
    unifiedClaimed: result.unified?.claimed ?? null,
    unifiedCompleted: result.unified?.completed ?? null,
    staleRecovered: result.staleRecovered,
    errors: result.errors,
  });

  const success = result.errors.length === 0 && result.lizzy != null && result.unified != null &&
    !result.lizzy.failed && !result.lizzy.blocked && !result.unified.failed && !result.unified.incomplete;
  return NextResponse.json({
    success,
    lizzy: result.lizzy,
    unified: result.unified,
    staleRecovered: result.staleRecovered,
    errors: result.errors,
    timestamp: new Date().toISOString(),
  }, { status: success ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}

export const GET = withRuntime(_GET);
