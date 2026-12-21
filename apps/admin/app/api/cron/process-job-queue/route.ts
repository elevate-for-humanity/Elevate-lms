import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { processJobQueue } from '@/lib/jobs/process-job-queue';

export const runtime = 'nodejs';
export const maxDuration = 120;
export const dynamic = 'force-dynamic';

/** Consumer for orphan job_queue types; every 5 min via cron-scheduler. */
async function handle(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const db = await requireAdminClient();
  if (!db) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  try {
    const result = await processJobQueue(db as never);
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    logger.error('[process-job-queue] failed', error);
    return NextResponse.json({ error: 'Job queue processing failed' }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
