/**
 * GET /api/cron/testing-slots
 *
 * Daily cron — keeps the Testing Center's rolling window of bookable
 * sessions published in `testing_slots`. Before this route existed the
 * sessions were seeded by one-off migrations; when the last batch ended
 * (Nov 7, 2026) the public booking calendar silently emptied and no one
 * could book a test. This route is the standing supply: every run plans
 * the next 28 days of shared sessions (Tue–Sat, 10:30 a.m.–1:00 p.m.
 * Eastern, capacity 6) and inserts only the ones that are missing.
 *
 * Schedule: daily with the 2 AM UTC maintenance group.
 * Secured by CRON_SECRET header. Idempotent — safe to run multiple times.
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { hydrateProcessEnv } from '@/lib/secrets';
import { ensureTestingSlots } from '@/lib/testing/slot-generator';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const authorized =
    Boolean(cronSecret) &&
    (req.headers.get('authorization') === `Bearer ${cronSecret}` ||
      req.headers.get('x-cron-secret') === cronSecret);
  if (!authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  await hydrateProcessEnv();

  try {
    const db = await requireAdminClient();
    const result = await ensureTestingSlots(db);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    logger.error(
      '[testing-slots] session generation failed',
      error instanceof Error ? error : new Error(String(error)),
    );
    return NextResponse.json({ error: 'Testing session generation failed' }, { status: 500 });
  }
}
