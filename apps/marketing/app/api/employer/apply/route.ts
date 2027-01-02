import { NextResponse } from 'next/server';
import { getAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { logger } from '@/lib/logger';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { notifyApplicationSubmission } from '@/lib/applications/submission-notifications';
import { findPendingApplication } from '@/lib/applications/pending-application.mjs';
import { autoApproveEmployerApplication } from '@/lib/employer/auto-approve-application';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function clean(value: unknown, max = 2000): string {
  return String(value ?? '')
    .trim()
    .slice(0, max);
}

function validEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

export async function POST(request: Request) {
  const limited = await applyRateLimit(request, 'contact');
  if (limited) return limited;

  try {
    const body = await request.json();
    const companyName = clean(body.companyName, 255);
    const contactName = clean(body.contactName, 255);
    const email = clean(body.email, 254).toLowerCase();
    const phone = clean(body.phone, 50);
    const industry = clean(body.industry, 120);
    const employeeCount = clean(body.employeeCount, 50);
    const hiringNeeds = clean(body.hiringNeeds || body.interestedIn, 6000);
    const notes = clean(body.notes, 6000);

    if (!companyName || !contactName || !email) {
      return NextResponse.json(
        { ok: false, error: 'Company name, contact name, and email are required.' },
        { status: 400 },
      );
    }
    if (!validEmail(email)) {
      return NextResponse.json(
        { ok: false, error: 'Enter a valid email address.' },
        { status: 400 },
      );
    }

    const admin = await getAdminClient();
    if (!admin) {
      return NextResponse.json(
        {
          ok: false,
          error: `Employer applications are temporarily unavailable. Please call ${PLATFORM_DEFAULTS.mainPhone}.`,
        },
        { status: 503 },
      );
    }

    // One live application per employer email. A repeat submit (double
    // click, retry after a slow response) returns the existing application
    // instead of stacking a duplicate row in the review queue. Dead records
    // (approved/rejected/withdrawn) never block a fresh application.
    const pending = await findPendingApplication(admin, {
      applicationType: 'employer',
      destinationTable: 'employer_applications',
      email,
    });
    if (pending) {
      return NextResponse.json(
        {
          ok: true,
          existing: true,
          applicationId: pending.referenceNumber,
          referenceNumber: pending.referenceNumber,
          applicationType: 'employer',
          notificationStatus: 'existing',
        },
        { status: 200 },
      );
    }

    const payload = {
      company_name: companyName,
      contact_name: contactName,
      email,
      phone,
      industry,
      employee_count: employeeCount,
      hiring_needs: hiringNeeds,
      notes,
    };

    const { data, error } = await admin
      .from('application_intake')
      .insert({
        application_type: 'employer',
        payload,
        source: 'public_form',
      })
      .select('id, created_at')
      .maybeSingle();

    if (error || !data?.id) {
      logger.error('[employer/apply] intake insert failed', error ?? undefined, {
        email,
        companyName,
      });
      return NextResponse.json(
        { ok: false, error: 'We could not save the employer application. Please try again.' },
        { status: 500 },
      );
    }

    // AFTER INSERT promotion updates the persisted intake row. Verify it before
    // acknowledging receipt or sending submission notifications.
    const { data: receipt, error: receiptError } = await admin
      .from('application_intake')
      .select('status, destination_table, destination_id')
      .eq('id', data.id)
      .single();
    if (
      receiptError ||
      receipt?.status !== 'processed' ||
      receipt?.destination_table !== 'employer_applications' ||
      !receipt?.destination_id
    ) {
      logger.error(
        '[employer/apply] review queue promotion unconfirmed',
        receiptError ?? undefined,
        { intakeId: data.id },
      );
      return NextResponse.json(
        {
          ok: false,
          referenceNumber: data.id,
          error: `Your request was saved, but processing could not be confirmed. Please call ${PLATFORM_DEFAULTS.mainPhone} with reference ${data.id} before submitting again.`,
        },
        { status: 503 },
      );
    }

    // Owner ruling (Dec 30, 2026): employer applications are approved
    // automatically — no admin review step. The approval creates the
    // employer record and provisions the portal account in the same
    // motion. A failure here never un-saves the application: it is
    // logged and queued as a staff exception, and the employer is never
    // told to wait on a review that no longer exists.
    let approval: Awaited<ReturnType<typeof autoApproveEmployerApplication>> | null = null;
    try {
      approval = await autoApproveEmployerApplication(admin, receipt.destination_id);
    } catch (approvalError) {
      logger.error(
        '[employer/apply] auto-approval failed; application preserved for exception handling',
        approvalError instanceof Error ? approvalError : undefined,
        { intakeId: data.id, destinationId: receipt.destination_id },
      );
      try {
        await admin.from('review_queue').insert({
          queue_type: 'employer_auto_approval',
          subject_type: 'employer',
          subject_id: receipt.destination_id,
          reasons: ['auto_approval_failed'],
          entity_type: 'employer_applications',
          entity_id: receipt.destination_id,
          review_type: 'employer_auto_approval',
          priority: 3,
          status: 'open',
          failed_rules: 'auto_approval_failed',
          system_recommendation: 'staff_exception_review',
          context: {
            application_id: receipt.destination_id,
            note: 'Auto-approval failed after the application was saved and promoted. Staff exception only — rerun auto-approval for this application.',
          },
          created_at: new Date().toISOString(),
        });
      } catch {
        // Exception recording is best-effort; the error log above stands.
      }
    }

    const safeCompany = escapeHtml(companyName);
    const safeName = escapeHtml(contactName);
    const safeEmail = escapeHtml(email);
    const safeRef = escapeHtml(data.id);
    const accessStep = approval?.accessLink
      ? `<li><a href="${escapeHtml(approval.accessLink)}">Open your employer portal</a> and set your password. Your portal account has already been created for <strong>${safeEmail}</strong>.</li>`
      : `<li>Sign in to the employer portal at <a href="https://app.elevateforhumanity.org/employer/setup">app.elevateforhumanity.org/employer/setup</a> with <strong>${safeEmail}</strong>. If this is your first visit, use the forgot-password option there to set your password.</li>`;
    const notifications = await notifyApplicationSubmission({
      db: admin,
      applicationId: data.id,
      applicationType: 'employer',
      applicantName: contactName,
      applicantEmail: email,
      applicantSubject: 'Employer Partnership Approved | Elevate for Humanity',
      applicantHtml: `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto"><h2>Your Employer Partnership Is Approved</h2><p>Hello ${safeName},</p><p>The employer partnership for <strong>${safeCompany}</strong> is approved — automatically, with no review wait.</p><p><strong>Reference:</strong> ${safeRef}</p><h3>What happens next — all in your portal, at your pace</h3><ol>${accessStep}<li>Confirm your company profile and tell us your hiring needs.</li><li>Review orientation and sign the partnership agreement.</li><li>Upload your onboarding documents — each one is approved as soon as you upload it.</li><li>When onboarding is complete, your employer account activates automatically and your welcome email arrives.</li></ol><p>Partnering is free — no fees, no tiers. You do not need to submit another application. Questions? Call ${PLATFORM_DEFAULTS.mainPhone}.</p></div>`,
      staffSubject: `[EMPLOYER APPLICATION — AUTO-APPROVED] ${companyName}`,
      staffHtml: `<h2>New Employer Partnership — Auto-Approved</h2><p><strong>${safeCompany}</strong><br>${safeName}<br>${safeEmail}<br>${escapeHtml(phone || 'No phone')}</p><p><strong>Reference:</strong> ${safeRef}</p><p><strong>Industry:</strong> ${escapeHtml(industry || 'Not provided')}</p><p><strong>Hiring/workforce needs:</strong> ${escapeHtml(hiringNeeds || 'Not provided')}</p><p>This application was approved automatically on submission under the standing rule — no review or action is needed. Record for visibility: <a href="https://admin.elevateforhumanity.org/employers/${receipt.destination_id}">employer record</a> · <a href="https://admin.elevateforhumanity.org/employers/applications/${receipt.destination_id}">application</a>.</p>${approval?.exception ? `<p><strong>Exception:</strong> ${escapeHtml(approval.exception)} — the approval stands; only the portal account link needs staff attention (queued in the review queue).</p>` : ''}`,
      metadata: { company_name: companyName, industry },
    });

    return NextResponse.json(
      {
        ok: true,
        applicationId: data.id,
        referenceNumber: data.id,
        applicationType: 'employer',
        notificationStatus: notifications,
      },
      { status: 201 },
    );
  } catch (error) {
    logger.error('[employer/apply] unexpected error', error instanceof Error ? error : undefined);
    return NextResponse.json(
      { ok: false, error: 'Unable to submit the employer application. Please try again.' },
      { status: 500 },
    );
  }
}
