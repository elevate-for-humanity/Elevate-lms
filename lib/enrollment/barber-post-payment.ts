/**
 * Barber Apprenticeship — Post-Payment Enrollment Pipeline
 *
 * State machine triggered on checkout.session.completed for barber programs.
 * Runs in order; each step is non-fatal unless marked critical.
 *
 * States written to applications.status:
 *   submitted → paid → approved → onboarding_sent
 */

import { logger } from '@/lib/logger';
import type { SupabaseClient } from '@/lib/supabase';
import { provisionAccount } from '@/lib/enrollment/provision-account';
import { ensureDigitalBinder } from '@/lib/enrollment/ensure-digital-binder';
import { cachePortalTypeForEnrollment } from '@/lib/portal/router';
import { BARBER_COURSE_ID } from '@/lib/barber/constants';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';

const BARBER_PROGRAM_SLUG = 'barber-apprenticeship';

export interface BarberPostPaymentInput {
  db: SupabaseClient;
  applicationId: string;
  stripeSessionId: string;
  stripePaymentIntentId?: string | null;
  amountPaidCents: number;
}

export interface BarberPostPaymentResult {
  success: boolean;
  enrollmentId?: string;
  error?: string;
  steps: Record<string, 'ok' | 'skipped' | 'failed'>;
}

export async function runBarberPostPayment(
  input: BarberPostPaymentInput,
): Promise<BarberPostPaymentResult> {
  const { db, applicationId, stripeSessionId, stripePaymentIntentId, amountPaidCents } = input;
  const steps: Record<string, 'ok' | 'skipped' | 'failed'> = {};
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || PLATFORM_DEFAULTS.siteUrl;

  // ── Step 1: Mark application paid (CRITICAL) ──────────────────────────────
  const { data: app, error: appErr } = await db
    .from('applications')
    .update({
      status: 'ready_to_enroll',
      payment_status: 'paid',
      payment_intent_id: stripePaymentIntentId ?? null,
      payment_received_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', applicationId)
    .select('id, email, first_name, last_name, phone, status, enrollment_id, onboarding_sent_at')
    .maybeSingle();

  if (appErr || !app) {
    logger.error('[barber-post-payment] Step 1 failed: application update', undefined, {
      applicationId,
      error: appErr?.message,
    });
    return { success: false, error: `Application update failed: ${appErr?.message}`, steps };
  }
  steps['mark_paid'] = 'ok';

  const studentEmail = app.email;
  const studentName = [app.first_name, app.last_name].filter(Boolean).join(' ') || studentEmail;
  const firstName = app.first_name || 'there';

  // ── Step 2: Find or create profile + program_enrollment (CRITICAL) ──────
  let enrollmentId: string | undefined = app.enrollment_id ?? undefined;
  let provisionEmailSent = false;

  if (!enrollmentId) {
    // Ensure a profile exists — provision one if not (creates account + sends credentials email)
    let profileId: string | null = null;
    const { data: existingProfile } = await db
      .from('profiles')
      .select('id')
      .eq('email', studentEmail.toLowerCase().trim())
      .maybeSingle();

    if (existingProfile?.id) {
      profileId = existingProfile.id;
      steps['provision_account'] = 'skipped';
    } else {
      const provision = await provisionAccount({
        db,
        email: studentEmail,
        fullName: studentName,
        phone: app.phone ?? null,
        programName: 'Barber Apprenticeship',
        programSlug: BARBER_PROGRAM_SLUG,
        postLoginUrl: `${siteUrl}/apprentice`,
        sendWelcomeEmail: !app.onboarding_sent_at,
      });
      provisionEmailSent = provision.emailSent === true;
      if (provision.error || !provision.userId) {
        logger.error('[barber-post-payment] Account provisioning failed', undefined, { error: provision.error });
        steps['provision_account'] = 'failed';
      } else {
        profileId = provision.userId;
        steps['provision_account'] = 'ok';
      }
    }

    if (!profileId) {
      logger.warn('[barber-post-payment] No profile — enrollment deferred', { studentEmail });
      steps['create_enrollment'] = 'skipped';
    } else {
      // Find the barber program
      const { data: program } = await db
        .from('programs')
        .select('id')
        .eq('slug', BARBER_PROGRAM_SLUG)
        .maybeSingle();

      if (!program?.id) {
        logger.error(
          '[barber-post-payment] Barber program not found in apprenticeship_programs table',
        );
        steps['create_enrollment'] = 'failed';
      } else {
        // Upsert enrollment
        const { data: existing } = await db
          .from('program_enrollments')
          .select('id')
          .eq('user_id', profileId)
          .eq('program_id', program.id)
          .maybeSingle();

        if (existing?.id) {
          enrollmentId = existing.id;
          steps['create_enrollment'] = 'skipped'; // already exists
        } else {
          const now = new Date().toISOString();
          const { data: newEnrollment, error: enrollErr } = await db
            .from('program_enrollments')
            .insert({
              student_id: profileId,
              user_id: profileId,
              program_id: program.id,
              program_slug: BARBER_PROGRAM_SLUG,
              course_id: BARBER_COURSE_ID,
              email: studentEmail,
              full_name: studentName,
              phone: app.phone ?? null,
              // Payment received — auto-enroll immediately (no admin gate for paid students).
              // The approved-paid admission check
              // (lib/learner/approved-paid-admission.mjs) requires
              // payment_status + the access fields below: without them a
              // paid student signs in and is bounced to
              // /lms/access-pending — experienced as "cannot log in".
              // Mirrors activatePaidApplication in
              // lib/enrollment/paid-application.ts.
              status: 'active', // AUTO-ENROLLED: Payment received immediately triggers enrollment (no admin gate)
              enrollment_state: 'enrolled',
              payment_status: 'paid',
              funding_source: 'self_pay',
              amount_paid_cents: amountPaidCents,
              stripe_checkout_session_id: stripeSessionId,
              stripe_payment_intent_id: stripePaymentIntentId ?? null,
              access_status: 'active',
              access_granted_at: now,
              self_pay_application_verified_at: now,
              payment_reference: stripeSessionId,
              enrolled_at: now,
            })
            .select('id')
            .maybeSingle();

          if (enrollErr || !newEnrollment) {
            logger.error('[barber-post-payment] Enrollment creation failed', undefined, {
              error: enrollErr?.message,
            });
            steps['create_enrollment'] = 'failed';
          } else {
            enrollmentId = newEnrollment.id;
            steps['create_enrollment'] = 'ok';
          }
        }

        // Link enrollment back to application
        if (enrollmentId) {
          await db
            .from('applications')
            .update({
              enrollment_id: enrollmentId,
              status: 'approved',
              updated_at: new Date().toISOString(),
            })
            .eq('id', applicationId);
        }

        // Cache portal_type on profile for fast post-login routing
        if (profileId && program?.id) {
          await cachePortalTypeForEnrollment(db, profileId, program.id);
        }
      }
    }
  } else {
    steps['create_enrollment'] = 'skipped'; // already linked
  }

  // ── Step 3: Repair dashboard routing + digital binder idempotently ────────
  if (enrollmentId) {
    const { data: enrolled } = await db
      .from('program_enrollments')
      .select('user_id')
      .eq('id', enrollmentId)
      .maybeSingle();

    if (enrolled?.user_id) {
      await Promise.all([
        db.from('profiles').update({
          enrollment_status: 'active',
          portal_type: 'apprentice',
        }).eq('id', enrolled.user_id),
        ensureDigitalBinder({ db, userId: enrolled.user_id, enrollmentId }),
      ]);
      steps['dashboard_and_binder'] = 'ok';
    } else {
      steps['dashboard_and_binder'] = 'failed';
    }
  }

  // ── Step 4: Create follow-up reminder for admin ───────────────────────────
  try {
    // Find CRM lead
    const { data: lead } = await db
      .from('crm_leads')
      .select('id')
      .eq('email', studentEmail.toLowerCase().trim())
      .maybeSingle();

    await db.from('follow_up_reminders').insert({
      due_at: new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString(), // 4 hours
      status: 'pending',
      type: 'enrollment-followup',
      lead_id: lead?.id ?? null,
      application_id: applicationId,
      note: `Paid barber student ${studentName} (${studentEmail}) — confirm host shop and start date.`,
    });

    // Advance CRM lead stage
    if (lead?.id) {
      await db
        .from('crm_leads')
        .update({
          stage: 'paid_awaiting_approval',
          priority: 'urgent',
          self_pay_interest: true,
          application_id: applicationId,
          updated_at: new Date().toISOString(),
        })
        .eq('id', lead.id);
    }

    steps['crm_reminder'] = 'ok';
  } catch (err) {
    logger.error('[barber-post-payment] CRM reminder failed (non-fatal)', err);
    steps['crm_reminder'] = 'failed';
  }

  // ── Step 4: Welcome + credentials email ──────────────────────────────────
  // provisionAccount already sends this for new users.
  // For existing users (profile already existed), send enrollment confirmation now.
  if (app.onboarding_sent_at || !enrollmentId) {
    steps['student_email'] = 'skipped';
  } else if (steps['provision_account'] === 'ok') {
    steps['student_email'] = provisionEmailSent ? 'ok' : 'failed';
  } else {
    try {
      const delivery = await provisionAccount({
        db,
        email: studentEmail,
        fullName: studentName,
        phone: app.phone ?? null,
        programName: 'Barber Apprenticeship',
        programSlug: BARBER_PROGRAM_SLUG,
        postLoginUrl: `${siteUrl}/apprentice`,
      });
      steps['student_email'] = delivery.emailSent === true ? 'ok' : 'failed';
    } catch (err) {
      logger.warn('[barber-post-payment] Enrollment confirmation email failed (non-fatal)', err);
      steps['student_email'] = 'failed';
    }
  }

  if (steps['student_email'] === 'ok') {
    try {
      const { error } = await db
        .from('applications')
        .update({ onboarding_sent_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('id', applicationId);
      if (error) throw error;
      steps['onboarding_record'] = 'ok';
    } catch {
      steps['onboarding_record'] = 'failed';
      logger.warn('[barber-post-payment] Welcome accepted but delivery record failed; review before resending');
    }
  }

  // ── Step 6: Send internal admin notification ───────────────────────────────
  try {
    const { sendEmail } = await import('@/lib/email/sendgrid');
    const adminUrl = `${siteUrl}/admin/applications`;

    await sendEmail({
      to: 'elevate4humanityedu@gmail.com',
      from: `${PLATFORM_DEFAULTS.orgName} <${PLATFORM_DEFAULTS.emailFromAddress}>`,
      replyTo: 'elevate4humanityedu@gmail.com',
      subject: `New Enrollment: ${studentName} — Barber Apprenticeship`,
      html: `
<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#1a1a1a;">
  <div style="background:#dc2626;padding:20px 28px;border-radius:8px 8px 0 0;">
    <p style="margin:0;color:#fff;font-weight:700;font-size:16px;">New Barber Apprenticeship Enrollment</p>
  </div>
  <div style="padding:28px;background:#fff;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 8px 8px;">
    <p style="margin:0 0 16px;font-size:15px;">A barber apprenticeship student has paid and is ready to start.</p>

    <table style="border-collapse:collapse;width:100%;margin-bottom:20px;">
      <tr style="background:#f8fafc;">
        <td style="padding:10px 12px;font-weight:700;border:1px solid #e2e8f0;width:140px;">Student Name</td>
        <td style="padding:10px 12px;border:1px solid #e2e8f0;">${studentName}</td>
      </tr>
      <tr>
        <td style="padding:10px 12px;font-weight:700;border:1px solid #e2e8f0;">Email</td>
        <td style="padding:10px 12px;border:1px solid #e2e8f0;">${studentEmail}</td>
      </tr>
      <tr style="background:#f8fafc;">
        <td style="padding:10px 12px;font-weight:700;border:1px solid #e2e8f0;">Phone</td>
        <td style="padding:10px 12px;border:1px solid #e2e8f0;">${app.phone || 'Not provided'}</td>
      </tr>
      <tr>
        <td style="padding:10px 12px;font-weight:700;border:1px solid #e2e8f0;">Program</td>
        <td style="padding:10px 12px;border:1px solid #e2e8f0;">Barber Apprenticeship</td>
      </tr>
      <tr style="background:#f8fafc;">
        <td style="padding:10px 12px;font-weight:700;border:1px solid #e2e8f0;">Payment</td>
        <td style="padding:10px 12px;border:1px solid #e2e8f0;color:#16a34a;font-weight:700;">✅ Paid — $${(amountPaidCents / 100).toFixed(2)}</td>
      </tr>
      <tr>
        <td style="padding:10px 12px;font-weight:700;border:1px solid #e2e8f0;">Onboarding</td>
        <td style="padding:10px 12px;border:1px solid #e2e8f0;">${app.onboarding_sent_at || steps['student_email'] === 'ok' ? 'Email accepted by provider' : 'Welcome email needs attention'}</td>
      </tr>
    </table>

    <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:16px;margin-bottom:20px;">
      <p style="margin:0 0 8px;font-weight:700;color:#dc2626;">Required Actions:</p>
      <ol style="margin:0;padding-left:20px;color:#374151;font-size:14px;">
        <li style="margin-bottom:6px;">Confirm host shop placement within 1–2 business days</li>
        <li style="margin-bottom:0;">Contact student to confirm start date</li>
      </ol>
    </div>

    <p style="text-align:center;">
      <a href="${adminUrl}" style="display:inline-block;background:#ea580c;color:#fff;padding:12px 28px;text-decoration:none;border-radius:8px;font-weight:700;">
        View in Admin Portal →
      </a>
    </p>
  </div>
</div>`,
    });

    steps['admin_email'] = 'ok';
  } catch (err) {
    logger.error('[barber-post-payment] Admin notification email failed (non-fatal)', err);
    steps['admin_email'] = 'failed';
  }

  logger.info('[barber-post-payment] Pipeline complete', { applicationId, enrollmentId, steps });

  return { success: true, enrollmentId, steps };
}
