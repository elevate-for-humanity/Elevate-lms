import { safeInternalError } from '@/lib/api/safe-error';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { approveApplication } from '@/lib/enrollment/approve';
import { sendEmail } from '@/lib/email';
import { logger } from '@/lib/logger';
import { toErrorMessage } from '@/lib/safe';
import { getErrorContext, normalizeError } from '@/lib/errors/normalize-error';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || PLATFORM_DEFAULTS.siteUrl;
const ADMIN_EMAIL = 'elevate4humanityedu@gmail.com';

async function sendEnrollmentConfirmationEmail({
  to,
  firstName,
  programName,
  checkinCode,
  shopName,
}: {
  to: string;
  firstName: string;
  programName: string;
  checkinCode?: string | null;
  shopName?: string | null;
}) {
  const logoUrl = `${SITE_URL}/images/Elevate_for_Humanity_logo_81bf0fab.jpg`;

  const checkinBlock = checkinCode
    ? `
          <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;padding:20px;margin:24px 0">
            <p style="margin:0 0 8px;font-size:14px;font-weight:bold;color:#1e40af">🏪 Your Shop Check-In Code</p>
            <p style="margin:0 0 12px;font-size:13px;color:#1e3a8a">Use this code to clock in and out at ${shopName || 'your training shop'} each day.</p>
            <div style="background:#1e40af;border-radius:6px;padding:14px;text-align:center">
              <span style="font-family:monospace;font-size:28px;font-weight:bold;color:#ffffff;letter-spacing:6px">${checkinCode}</span>
            </div>
            <p style="margin:12px 0 0;font-size:12px;color:#3b82f6;text-align:center">
              Go to <a href="${SITE_URL}/pwa/barber/checkin" style="color:#1d4ed8">${SITE_URL}/pwa/barber/checkin</a> and enter this code
            </p>
          </div>`
    : '';

  await sendEmail({
    to,
    subject: `You're enrolled in ${programName} — ${PLATFORM_DEFAULTS.orgName}`,
    html: `
      <div style="max-width:600px;margin:0 auto;font-family:Georgia,serif;color:#1a1a1a;background:#ffffff">
        <div style="text-align:center;padding:32px 24px 24px">
          // IMAGE-CONTRACT: allow raw img because legacy markup
          <img src="${logoUrl}" alt="${PLATFORM_DEFAULTS.orgName}" width="160" style="max-width:160px;height:auto" />
        </div>
        <div style="padding:0 32px 32px">
          <h2 style="font-weight:normal;font-size:22px;margin:0 0 20px;color:#1a1a1a">Hi ${firstName}, you're enrolled!</h2>
          <p style="font-size:15px;line-height:1.7;margin:0 0 16px">
            You've completed onboarding and your enrollment in <strong>${programName}</strong> is now active.
            Your courses are unlocked and ready to start.
          </p>
          <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:20px;margin:24px 0">
            <p style="margin:0;font-size:15px;font-weight:bold;color:#15803d">✅ Enrollment confirmed — ${programName}</p>
          </div>
          ${checkinBlock}
          <h3 style="font-size:16px;font-weight:bold;margin:0 0 12px;color:#1a1a1a">What happens next</h3>
          <ol style="margin:0 0 24px;padding-left:20px;font-size:14px;color:#333;line-height:1.9">
            <li>Log in to your student dashboard to access your courses</li>
            <li>Complete your first lesson — it takes about 15 minutes</li>
            <li>Track your progress and earn your first badge</li>
            <li>Your advisor will reach out within 1 business day to confirm your schedule</li>
            <li>Attend your first in-person session on your confirmed start date</li>
          </ol>
          <div style="text-align:center;margin:28px 0">
            <a href="${SITE_URL}/learner/dashboard"
               style="display:inline-block;padding:14px 40px;background:#1a1a1a;color:#ffffff;text-decoration:none;border-radius:6px;font-family:Arial,sans-serif;font-weight:bold;font-size:15px">
              Go to My Dashboard
            </a>
          </div>
          <div style="border-top:1px solid #e0e0e0;margin-top:12px;padding-top:16px;font-family:Arial,sans-serif;font-size:13px;color:#555">
            <p style="margin:0 0 8px">Questions? We're here to help:</p>
            <p style="margin:0 0 4px">📞 <a href="tel:${PLATFORM_DEFAULTS.supportPhone}" style="color:#555">${PLATFORM_DEFAULTS.supportPhone}</a></p>
            <p style="margin:0">✉️ <a href="mailto:elevate4humanityedu@gmail.com" style="color:#555">elevate4humanityedu@gmail.com</a></p>
          </div>
          <div style="border-top:1px solid #e0e0e0;margin-top:32px;padding-top:20px;text-align:center;font-family:Arial,sans-serif;font-size:12px;color:#999">
            <p style="margin:0 0 4px">${PLATFORM_DEFAULTS.orgName} Career &amp; Technical Institute</p>
            <p style="margin:0 0 4px">120 East Market Street, Suite 930, Indianapolis, IN 46204</p>
            <p style="margin:0"><a href="${SITE_URL}" style="color:#999;text-decoration:underline">${PLATFORM_DEFAULTS.canonicalDomain}</a> &nbsp;|&nbsp; ${PLATFORM_DEFAULTS.supportPhone}</p>
          </div>
        </div>
      </div>`,
  });
}

async function _POST(request: NextRequest) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
    if (rateLimited) return rateLimited;

    const supabase = await createClient();
    const verifiedSession = await getVerifiedUser(supabase);
    if (verifiedSession.status === 'verification_unavailable') {
      return NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      );
    }
    const user = verifiedSession.user;

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const userId = user.id;
    const db = await requireAdminClient();
    if (!db)
      return NextResponse.json({ error: 'Admin client failed to initialize' }, { status: 500 });

    // Fetch profile + most recent application + enrollment in parallel
    const [profileResult, appResult, enrollmentResult] = await Promise.all([
      db
        .from('profiles')
        .select('first_name, last_name, full_name, email, onboarding_completed, enrollment_status')
        .eq('id', userId)
        .maybeSingle(),
      db
        .from('applications')
        .select('id, status, program_id, program_interest, support_notes')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      db
        .from('program_enrollments')
        .select('id, program_id, enrollment_state')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    if (profileResult.error) {
      // error.message goes to server log only — response body uses a static string.
      logger.error('[onboarding/complete] Failed to fetch profile', undefined, {
        userId,
        errorCode: profileResult.error.code,
      });
      return NextResponse.json({ error: 'Failed to load user profile' }, { status: 500 });
    }

    const profile = profileResult.data;
    const application = appResult.data;
    const enrollment = enrollmentResult.data;

    // Idempotent — already fully enrolled, just return success
    if (
      profile?.onboarding_completed &&
      profile?.enrollment_status === 'active' &&
      enrollment?.enrollment_state === 'active'
    ) {
      return NextResponse.json({ success: true, alreadyComplete: true });
    }

    // Mark onboarding complete
    await db
      .from('profiles')
      .update({
        onboarding_completed: true,
        onboarding_completed_at: new Date().toISOString(),
      })
      .eq('id', userId);

    // Run approval pipeline if application not yet approved
    const programId = enrollment?.program_id || application?.program_id || null;
    if (application?.id && application.status !== 'approved') {
      const approvalResult = await approveApplication(db, {
        applicationId: application.id,
        programId,
        fundingType: null,
        role: 'student',
      });
      if (approvalResult.success) {
        logger.info('[onboarding/complete] Application approved', {
          userId,
          applicationId: application.id,
        });
      } else {
        logger.warn('[onboarding/complete] Approval failed', {
          userId,
          error: approvalResult.error,
        });
      }
    } else if (enrollment && enrollment.enrollment_state !== 'active') {
      // Enrollment exists but not active — activate it
      await db
        .from('program_enrollments')
        .update({ enrollment_state: 'active', status: 'active' })
        .eq('id', enrollment.id);
    }

    // Resolve program name for email
    let programName = 'your training program';
    if (programId) {
      const { data: prog } = await db
        .from('apprenticeship_programs')
        .select('name')
        .eq('id', programId)
        .maybeSingle();
      if (prog?.name) programName = prog.name;
    }
    if (programName === 'your training program' && application?.program_interest) {
      programName = application.program_interest.replace(/-/g, ' ');
    }

    const email = profile?.email || user.email || '';
    const firstName = profile?.first_name || profile?.full_name?.split(' ')[0] || 'Student';

    // Determine whether this is an apprenticeship program — used for check-in code lookup
    // and apprentices record provisioning below.
    const apprenticeshipKeywords = ['barber', 'cosmetology', 'hvac', 'electrical', 'plumbing', 'nail'];
    const programSlug = (enrollment as any)?.program_slug ?? application?.program_interest ?? '';
    const isApprenticeship = apprenticeshipKeywords.some(
      (k) => programSlug.toLowerCase().includes(k) || programName.toLowerCase().includes(k),
    );

    // Look up check-in code for apprenticeship programs — included in confirmation email
    let checkinCode: string | null = null;
    let checkinShopName: string | null = null;
    if (isApprenticeship) {
      // Find the apprentice's assigned shop (may have just been created above)
      const { data: apprenticeRecord } = await db
        .from('apprentices')
        .select('shop_id')
        .eq('user_id', userId)
        .maybeSingle();

      const shopId = apprenticeRecord?.shop_id ?? null;
      if (shopId) {
        const { data: codeRow } = await db
          .from('shop_checkin_codes')
          .select('code, name')
          .eq('shop_id', shopId)
          .eq('status', 'active')
          .gt('expires_at', new Date().toISOString())
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        checkinCode = codeRow?.code ?? null;
        checkinShopName = codeRow?.name ?? null;
      }
    }

    if (email) {
      // Non-blocking — don't fail the request if email fails
      sendEnrollmentConfirmationEmail({
        to: email,
        firstName,
        programName,
        checkinCode,
        shopName: checkinShopName,
      }).catch((err) => logger.warn('[onboarding/complete] Enrollment email failed', err));

      sendEmail({
        to: ADMIN_EMAIL,
        subject: `[ENROLLED] ${profile?.full_name || firstName} — ${programName}`,
        html: `<p><strong>${profile?.full_name || firstName}</strong> completed onboarding and is now enrolled in <strong>${programName}</strong>.</p><p>Email: <a href="mailto:${email}">${email}</a></p><p><a href="${SITE_URL}/admin/enrollments">View in Admin</a></p>`,
      }).catch((err) => logger.warn('[onboarding/complete] Admin notification failed', err));
    }

    // Provision students record (required for program_enrollments and clock-in)
    // students.id is the PK — not a FK to profiles. Use userId as the id for easy lookup.
    const { data: existingStudent } = await db
      .from('students')
      .select('id')
      .eq('id', userId)
      .maybeSingle();

    if (!existingStudent) {
      const nameParts = (profile?.full_name ?? '').trim().split(' ');
      const firstName = profile?.first_name ?? nameParts[0] ?? null;
      const lastName =
        profile?.last_name ?? (nameParts.length > 1 ? nameParts.slice(1).join(' ') : null);
      await db
        .from('students')
        .insert({
          id: userId,
          email: profile?.email ?? user.email ?? null,
          first_name: firstName,
          last_name: lastName,
          state: 'IN',
          funding_type: 'apprenticeship',
          eligibility_verified: true,
          eligibility_verified_at: new Date().toISOString(),
          program_name: programName !== 'your training program' ? programName : null,
        })
        .then(({ error }) => {
          if (error) logger.warn('[onboarding/complete] students insert failed', error);
        });
    }

    // Provision apprentices record for apprenticeship programs (required for clock-in)
    if (isApprenticeship) {
      const { data: existingApprentice } = await db
        .from('apprentices')
        .select('id')
        .eq('user_id', userId)
        .maybeSingle();

      if (!existingApprentice) {
        // Resolve shop_id from the application's host shop name.
        // support_notes may be JSON (new applications) or plain text (older ones).
        let shopId: string | null = null;
        if (application?.support_notes) {
          let hostShopName: string | null = null;
          const raw = application.support_notes as string;
          // Try JSON first
          try {
            const parsed = JSON.parse(raw);
            hostShopName = parsed?.hostShopName ?? null;
          } catch {
            // Plain text format: "Has Host Shop: yes\nHost Shop Name: Kountry Kutz"
            const match = raw.match(/Host Shop Name:\s*(.+)/i);
            hostShopName = match?.[1]?.trim() ?? null;
          }

          if (hostShopName) {
            const { data: matchedShop } = await db
              .from('shops')
              .select('id')
              .ilike('name', `%${hostShopName}%`)
              .eq('active', true)
              .limit(1)
              .maybeSingle();
            shopId = matchedShop?.id ?? null;
            if (!shopId) {
              logger.warn('[onboarding/complete] host shop not found in shops table', {
                hostShopName,
                userId,
              });
            }
          }
        }

        await db
          .from('apprentices')
          .insert({
            user_id: userId,
            program_id: programId ?? null,
            status: 'active',
            start_date: new Date().toISOString().split('T')[0],
            shop_id: shopId,
          })
          .then(({ error }) => {
            if (error) logger.warn('[onboarding/complete] apprentices insert failed', error);
          });
      }
    }

    return NextResponse.json({
      success: true,
      message: 'Onboarding complete. Enrollment activated.',
      programName,
    });
  } catch (error) {
    logger.error(
      'Onboarding completion error:',
      error instanceof Error ? error : new Error(String(error)),
    );
    return NextResponse.json(
      { error: toErrorMessage(error) || 'Failed to complete onboarding' },
      { status: 500 },
    );
  }
}

export const POST = withApiAudit('/api/onboarding/complete', _POST);
