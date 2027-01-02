import { requireAdminClient } from '@/lib/supabase/admin';
import { queuePaidEnrollmentCertificates } from '@/lib/certificates/enrollment-issuance';
import { NextResponse } from 'next/server';
import { hydrateProcessEnv } from '@/lib/secrets';
import { processInterofficeOutbox, queueInterviewFollowups, reclaimStaleInterofficeOutbox } from '@/lib/email/interoffice-outbox';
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
    let certificates: { queued: number } | { error: string };
    try {
      certificates = await queuePaidEnrollmentCertificates(await requireAdminClient());
    } catch {
      certificates = { error: 'Certificate discovery failed; existing outbox will still be processed' };
    }
    // Re-drive any row stranded in 'processing' by a died-mid-send run
    // before draining; a reclaim failure must not block the drain.
    let reclaimed = 0;
    try {
      reclaimed = await reclaimStaleInterofficeOutbox();
    } catch {
      reclaimed = 0;
    }
    // Existing approved messages must not be blocked by a failure in follow-up discovery.
    const delivery = await processInterofficeOutbox();
    let followups: { queued: number } | { error: string };
    try {
      followups = await queueInterviewFollowups();
    } catch {
      followups = { error: 'Follow-up discovery failed; existing outbox was still processed' };
    }
    return NextResponse.json({ ...delivery, reclaimed, followups, certificates });
  } catch {
    return NextResponse.json({ error: 'Interoffice queue failed' }, { status: 503 });
  }
}
