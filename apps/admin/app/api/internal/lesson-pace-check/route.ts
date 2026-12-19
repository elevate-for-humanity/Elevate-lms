import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { runLessonPaceCheck } from '@/lib/ellie/checks';

export const runtime = 'nodejs';
export const maxDuration = 120;
export const dynamic = 'force-dynamic';

/**
 * ELLIE (curriculum) check — cron-scheduler called this path for
 * months while no route existed (404, warning-swallowed). Real query
 * + durable idempotent notifications; failures return 500 loudly.
 */
async function handle(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const db = await requireAdminClient();
  if (!db) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  try {
    const result = await runLessonPaceCheck(db as never);
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    logger.error('[ellie lesson-pace-check] failed', error);
    return NextResponse.json({ error: 'ELLIE check failed' }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
