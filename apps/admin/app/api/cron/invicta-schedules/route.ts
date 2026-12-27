import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { processDueInvictaSchedules } from '@/lib/invicta/schedules';

export const runtime = 'nodejs';
export const maxDuration = 120;
export const dynamic = 'force-dynamic';

/**
 * Invicta customer schedules sweep; every 5 min via cron-scheduler
 * (the same carrier as process-job-queue and store-paypal-recovery).
 *
 * Fires the customer standing orders that are due — goal work,
 * recurring jobs, digests — through lib/invicta/schedules.ts, which
 * re-checks each customer's permission, access, and credits at firing
 * time and ledgers every firing, including refusals.
 */
async function handle(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const db = await requireAdminClient();
  if (!db) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  try {
    const result = await processDueInvictaSchedules(db as never);
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    logger.error('[invicta-schedules] failed', error);
    return NextResponse.json({ error: 'Invicta schedule processing failed' }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
