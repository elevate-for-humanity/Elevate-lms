import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { runPostApprovalActions } from '@/lib/enrollment/post-approval';
import { logger } from '@/lib/logger';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { excludeQaProfiles } from '@/lib/admin/operational-profile-query';
import { findOnboardingEmailEnrollment } from '@/lib/enrollment/onboarding-email-recipient';
import { generateEnrollmentPasswordSetupLink } from '@/lib/enrollment/account-links';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * POST /api/admin/applications/bulk-send-onboarding
 *
 * Sends missing onboarding emails only to approved, provisioned enrollments.
 * Processes up to 50 at a time to stay within the 60s timeout.
 *
 * Body: { limit?: number } — defaults to 50
 */
async function _POST(req: NextRequest) {
  const rateLimited = await applyRateLimit(req, 'strict');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireAdmin(req);
  if (auth.error) return auth.error;

  const db = await requireAdminClient();
  const body = await req.json().catch(() => ({}));
  const requestedLimit = Number(body.limit ?? 50);
  const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(Math.floor(requestedLimit), 50)) : 50;
  const includeTest = body.includeTest === true;
  let cursor: string | null = body.cursor ?? null;
  if (cursor !== null && (typeof cursor !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cursor))) {
    return NextResponse.json({ error: 'Invalid continuation cursor' }, { status: 400 });
  }
  const results = { sent: 0, failed: 0, skipped: 0, scanned: 0, emails: [] as string[] };
  const pageSize = 25;
  const maxScan = 250;
  const deadline = Date.now() + 45_000;
  let hasMore = false;

  // Stable keyset pagination advances past incomplete records. A bounded run
  // returns its cursor so the next run never reselects the same skipped page.
  scan: while (results.scanned < maxScan && results.sent + results.failed < limit && Date.now() < deadline) {
    let query = db.from('applications')
      .select('id, email, full_name, first_name, last_name, phone, program_slug, program_interest, program_id, funding_type, status, user_id')
      .not('user_id', 'is', null)
      .not('program_id', 'is', null)
      .is('onboarding_sent_at', null)
      .in('status', ['approved', 'enrolled']);
    if (!includeTest) query = excludeQaProfiles(query);
    if (cursor) query = query.gt('id', cursor);
    const { data: apps, error } = await query.order('id', { ascending: true }).limit(pageSize);
    if (error || !apps) {
      logger.error('[bulk-send-onboarding] Candidate lookup failed', error);
      return NextResponse.json({ success: false, ...results, next_cursor: cursor, error: 'Unable to load remaining enrollments. Confirm the reported sends before continuing.' }, { status: 503 });
    }
    hasMore = apps.length === pageSize;
    for (const app of apps) {
      if (results.scanned >= maxScan || results.sent + results.failed >= limit || Date.now() >= deadline) {
        hasMore = true;
        break scan;
      }
      cursor = app.id;
      results.scanned++;
      if (!app.email) { results.skipped++; continue; }
      try {
        const enrollmentId = await findOnboardingEmailEnrollment(db, app);
        if (!enrollmentId) { results.skipped++; continue; }
        let programSlug = app.program_slug || app.program_interest || null;
        if (!programSlug && app.program_id) {
          const { data: program } = await db.from('programs').select('slug').eq('id', app.program_id).maybeSingle();
          programSlug = program?.slug ?? null;
        }
        const studentName = [app.first_name, app.last_name].filter(Boolean).join(' ') || app.email;
        const passwordSetupLink = await generateEnrollmentPasswordSetupLink(db, app.email);
        const delivery = await runPostApprovalActions({
          db, applicationId: app.id, programSlug, studentEmail: app.email, studentName,
          studentPhone: app.phone ?? null, fundingType: app.funding_type ?? null,
          tempPassword: null, enrollmentId, passwordSetupLink,
        });
        if (!delivery.emailSent) { results.failed++; continue; }
        const { error: stampError } = await db.from('applications')
          .update({ onboarding_sent_at: new Date().toISOString() }).eq('id', app.id);
        results.sent++;
        results.emails.push(app.email);
        if (stampError) {
          // The provider accepted the message. Stop here and surface the exact
          // outcome rather than inviting a blind repeat of an uncertain record.
          return NextResponse.json({ success: false, ...results, next_cursor: cursor, error: 'Email was sent but its application record could not be updated. Review before resending.' }, { status: 503 });
        }
      } catch (err) {
        logger.error('[bulk-send-onboarding] Failed for', undefined, { applicationId: app.id, err });
        results.failed++;
      }
    }
    if (!hasMore) break;
  }

  logger.info('[bulk-send-onboarding] Complete', { ...results, adminId: auth.id });
  return NextResponse.json({ success: true, ...results, total: results.scanned, next_cursor: hasMore ? cursor : null });
}

export const POST = _POST;
