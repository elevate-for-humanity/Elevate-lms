import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { sweepAllQueues } from '@/lib/recovery/autonomous-recovery-sweeper.mjs';
import { createSupabaseRecoveryAdapter } from '@/lib/recovery/supabase-recovery-adapter.mjs';

export const runtime = 'nodejs';
export const maxDuration = 300;
export const dynamic = 'force-dynamic';

/**
 * Autonomous recovery sweeper (PARIS unification, ledger line 11).
 *
 * Periodically dispositions stranded work in EVERY queue that has
 * stranded before: ai_tasks, ultimate_build_jobs,
 * ultimate_course_builds, agentic_build_tasks, paris_code_repairs.
 * Per-queue policy lives in lib/recovery/autonomous-recovery.mjs:
 * bounded retry with backoff, reclaim of dead running leases, or
 * escalation into autonomous_recovery_events — never a silent drop.
 *
 * Paris repairs are escalate-only here: dispatch stays with the Paris
 * repair monitor and its RECOVERY_BLOCKER semantics. When the monitor
 * defers (admin_source / admin_capability), this sweeper is what makes
 * the resulting strand visible instead of idle.
 *
 * Invoked by the Cron Scheduler workflow's every-5-minutes queue
 * processors job; safe to run concurrently (per-row CAS/lease claims
 * plus the event ledger's unique signature).
 */
async function handle(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const supabase = await requireAdminClient();
  if (!supabase) {
    return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  }
  try {
    const adapter = createSupabaseRecoveryAdapter(supabase as never);
    const result = await sweepAllQueues(adapter, {
      sweeperId: `cron-${new Date().toISOString()}`,
    });
    if (result.totals.escalated > 0 || result.totals.reclaimed > 0) {
      logger.warn('[Autonomous Recovery] stranded work dispositioned', result.totals);
    }
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    logger.error('[Autonomous Recovery] sweep failed:', error);
    return NextResponse.json({ error: 'Recovery sweep failed' }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
