// PUBLIC ROUTE: compliance / ethics report intake.
// Shell audit M1 (2026-12-12): this endpoint did not exist and the page
// showed "Report Submitted" regardless of failure. Now the report is
// inserted into compliance_reports first, the compliance mailbox is
// notified, and success is returned only after the row exists.
import { NextResponse } from 'next/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { clean, validEmail, requireDb, notifyMailbox } from '@/lib/intake/public-request';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request) {
  const limited = await applyRateLimit(request, 'contact');
  if (limited) return limited;

  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ ok: false, error: 'Invalid request.' }, { status: 400 });

  const reportType = clean(body.type, 120);
  const description = clean(body.description, 8000);
  const anonymous = body.anonymous === true;
  // Fold union (2026-12-16): main's page sends `contact`; accept both.
  const reporterEmail = anonymous ? '' : clean(body.email ?? body.contact, 254).toLowerCase();
  const reporterName = anonymous ? '' : clean(body.name, 160);

  if (!['safety', 'harassment', 'fraud', 'policy', 'other'].includes(reportType) || description.length < 10) {
    return NextResponse.json(
      { ok: false, error: 'Choose a report type and describe the concern (at least 10 characters).' },
      { status: 400 },
    );
  }
  if (!anonymous && !validEmail(reporterEmail)) {
    return NextResponse.json({ ok: false, error: 'Enter a valid email address, or submit anonymously.' }, { status: 400 });
  }

  const { db, response } = await requireDb('Compliance reporting');
  if (!db) return response;

  // Attach the signed-in reporter when there is one and they did not ask
  // for anonymity. Anonymous reports store no identity at all.
  let reporterUserId: string | null = null;
  if (!anonymous) {
    try {
      const supabase = await createClient();
      const verified = await getVerifiedUser(supabase);
      reporterUserId = verified.user?.id ?? null;
    } catch {
      reporterUserId = null;
    }
  }

  const { data: report, error } = await db
    .from('compliance_reports')
    .insert({
      report_type: reportType,
      description,
      anonymous,
      reporter_name: reporterName || null,
      reporter_email: reporterEmail || null,
      reporter_user_id: reporterUserId,
      status: 'new',
      source: 'marketing-compliance-report',
    })
    .select('id, created_at')
    .single();

  if (error || !report) {
    logger.error('[compliance/report] insert failed', { code: error?.code, message: error?.message });
    return NextResponse.json(
      { ok: false, error: `Your report could not be saved, so it was not submitted. Please try again or call ${PLATFORM_DEFAULTS.mainPhone}.` },
      { status: 503 },
    );
  }

  const notified = await notifyMailbox({
    to: `compliance@${PLATFORM_DEFAULTS.canonicalDomain}`,
    subject: `New compliance report (${reportType}) — ${report.id}`,
    replyTo: reporterEmail || undefined,
    lines: [
      ['Report ID', report.id],
      ['Type', reportType],
      ['Anonymous', anonymous ? 'Yes' : 'No'],
      ['Reporter', anonymous ? '' : reporterName || reporterEmail],
      ['Description', description],
    ],
  });

  await db
    .from('compliance_reports')
    .update({ notification_status: notified ? 'sent' : 'failed', notified_at: notified ? new Date().toISOString() : null })
    .eq('id', report.id);

  return NextResponse.json({ ok: true, id: report.id, notified }, { status: 201 });
}
