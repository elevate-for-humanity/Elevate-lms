import { NextRequest, NextResponse } from 'next/server';

import { withRuntime } from '@/lib/api/withRuntime';
import { requireAdminClient } from '@/lib/supabase/admin';
import { runHolderWeeklyDigests } from '@/lib/program-holder/weekly-digest-run';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * End-of-week incomplete digest for program holders (Phase 4).
 *
 * Auth + response shape mirror the sibling LMS cron route
 * (process-notifications): Bearer CRON_SECRET or 401. Invoked weekly
 * from the "weekly" job in .github/workflows/cron-scheduler.yml
 * (Monday 09:00 UTC slot); the digest evaluates each enrollment's most
 * recently COMPLETED pace week, so the Monday run reports the week
 * that just ended. Idempotent per holder per calendar week — see
 * lib/program-holder/weekly-digest-run.ts.
 *
 * This route only ENQUEUES: the in-app copy is a `notifications` row and
 * the email copy is a `notification_outbox` row drained by
 * processNotificationQueue. Nothing is sent directly from here, and no
 * student data is written.
 */
function authorized(request: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');
  return Boolean(cronSecret) && authHeader === `Bearer ${cronSecret}`;
}

async function run(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const db = await requireAdminClient();
    // Pace weeks are anchored on enrollment dates; "today" is the
    // school's local date (America/New_York), matching the workspace
    // loader's convention in lib/program-holder/workspace.ts.
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/New_York',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const result = await runHolderWeeklyDigests(db, today);
    return NextResponse.json({
      success: true,
      ...result,
      runtime: 'lms-failover',
      timestamp: new Date().toISOString(),
    });
  } catch {
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}

export const POST = withRuntime(run);
export const GET = withRuntime(run);
