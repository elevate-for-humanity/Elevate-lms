import { NextResponse } from 'next/server';
import { hydrateProcessEnv } from '@/lib/secrets';
import { processInterofficeSmsOutbox } from '@/lib/notifications/interoffice-sms-outbox';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export async function GET(request: Request) {
  await hydrateProcessEnv();
  if (
    !process.env.CRON_SECRET ||
    request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`
  )
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const delivery = await processInterofficeSmsOutbox();
    // Surface the held-for-review backlog in every run record (fix program
    // A-36, Dec 30 2026): 'review_required' rows are held by design — an
    // unconfirmed send may already have been delivered and is never
    // resent automatically — but the held count used to be invisible, so
    // the backlog grew without any surface naming it.
    let reviewRequiredBacklog: number | null = null;
    try {
      const { requireAdminClient } = await import('@/lib/supabase/admin');
      const db = await requireAdminClient();
      const { count } = await db
        .from('interoffice_sms_outbox')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'review_required');
      reviewRequiredBacklog = count ?? null;
    } catch {
      reviewRequiredBacklog = null;
    }
    return NextResponse.json({ ...delivery, reviewRequiredBacklog });
  } catch {
    return NextResponse.json({ error: 'Interoffice SMS queue failed' }, { status: 503 });
  }
}
