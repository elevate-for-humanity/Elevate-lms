import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { isAuthorizedCronRequest } from '@/lib/server/cron-auth';
import { logger } from '@/lib/logger';
import { runJourneySupervisor } from '@/lib/ai/supervisor/journey-supervisor';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * PARIS journey supervisor — every 15 minutes via cron-scheduler
 * (the registration is in .github/workflows/cron-scheduler.yml).
 *
 * Owner order (Jan 1, 2027): while the unified team runs
 * unattended, a supervisor stands in front of it making sure
 * repairs traveling the journey are doing what they are supposed
 * to do. Each sweep reads the ledger (paris_code_repairs,
 * paris_repair_events, paris_repair_phase_jobs, compliance_events),
 * evaluates every repair in the 24h supervision set against the
 * seven checks (ownership, stage trail, supersession, planner
 * loop, certified closure, signed-but-marked-failed, stall), and
 * records its verdicts as supervisor.verdict events. It never
 * mutates a repair and never blocks the road; deviations also
 * raise one notification per repair per day.
 */
async function supervise(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const db = await requireAdminClient();
  if (!db) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  try {
    const summary = await runJourneySupervisor(db as never);
    return NextResponse.json({
      success: true,
      checked: summary.checked,
      conforming: summary.conforming,
      deviations: summary.deviations,
      written: summary.written,
      unchanged: summary.unchanged,
      errors: summary.errors,
      verdicts: summary.verdicts.map((v) => ({
        repairId: v.repairId,
        verdict: v.verdict,
        codes: v.deviations.map((d) => d.code),
        owner: v.owner,
        repairStatus: v.repairStatus,
      })),
    });
  } catch (error) {
    logger.error('[paris-journey-supervisor] sweep failed', error);
    return NextResponse.json({ error: 'Journey supervisor sweep failed' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  return supervise(request);
}

export async function GET(request: NextRequest) {
  return supervise(request);
}
