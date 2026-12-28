import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { recoverStrandedPayPalStoreOrders } from '@/lib/store/paypal-capture-recovery';

export const runtime = 'nodejs';
export const maxDuration = 120;
export const dynamic = 'force-dynamic';

/**
 * Stranded PayPal store-order recovery; every 5 min via cron-scheduler.
 * Captures approved-but-uncaptured store orders from PayPal's own record
 * and terminally fails the ones PayPal says can never complete, so no
 * approved order sits silently at pending.
 */
async function handle(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const db = await requireAdminClient();
  if (!db) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  try {
    const result = await recoverStrandedPayPalStoreOrders(db as never);
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    logger.error('[store-paypal-recovery] failed', error);
    return NextResponse.json({ error: 'PayPal capture recovery failed' }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
