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
 * (Lizzy's production queue, the unified four-agent surface, stale
 * Studio recovery). The queue is event-driven: task inserts fire
 * the drain immediately (in-process via
 * lib/autopilot/agent-queue-trigger.ts, and from the database via
 * the ai_tasks insert trigger in migration 20261213180000, which
 * calls this route through pg_net). This route is also the manual
 * fire-anytime trigger (cron-scheduler workflow_dispatch job
 * 'agent-queue-drain'). It is deliberately NOT on any schedule —
 * the Dec 13, 2026 engines proof failure was a queued UNIFIED row
 * waiting on the daily tick, and the fix after that (a 5-minute
 * cron step) still made work wait for a clock; this route's
 * callers are events and people, not cadences.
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
