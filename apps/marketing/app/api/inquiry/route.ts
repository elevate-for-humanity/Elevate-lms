import { PUBLIC_CONTACT_PHONE } from '@/lib/config/public-contact-phone';
// PUBLIC ROUTE: public inquiry form
import { logger } from '@/lib/logger';

import { NextResponse } from 'next/server';
import { sendEmail } from '@/lib/email/sendgrid';
import { createClient } from '@/lib/supabase/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { publicUrl } from '@/lib/routing/public-origin';
import { organization } from '@/lib/config/organization';
import { scoreLead, updateLeadScore } from '@/lib/crm/lead-scoring';
import { getVerifiedProgramFunding } from '@/lib/programs/funding-registry';
export const runtime = 'nodejs';
export const maxDuration = 30;

export const dynamic = 'force-dynamic';

const ADMIN_EMAIL = 'elevate4humanityedu@gmail.com';
const ADMIN_SMS = process.env.ADMIN_SMS_GATEWAY || '';

async function _POST(req: Request) {
  try {
    const rateLimited = await applyRateLimit(req, 'strict');
    if (rateLimited) return rateLimited;

    const contentType = req.headers.get('content-type');
    let data;

    if (contentType?.includes('application/json')) {
      data = await req.json();
    } else {
      const formData = await req.formData();
      data = {
        name: formData.get('name'),
        email: formData.get('email'),
        phone: formData.get('phone'),
        program: formData.get('program'),
        funding: formData.get('funding'),
      };
    }

    const { name, email, phone, program, funding } = data;

    // Validate before touching the database
    if (!name || !email || !phone || !program) {
      return NextResponse.json({ error: 'Please fill in all required fields' }, { status: 400 });
    }

    // Save inquiry to database. public.inquiries contract: (inquiry_type
    // NOT NULL, data jsonb NOT NULL, funding_type, program_interest, source,
    // status) — the submitter's flat fields live inside the data payload.
    // Supabase returns insert errors instead of throwing, so the result MUST
    // be checked: until 2026-11-28 every insert was rejected on unknown
    // columns and the failure was swallowed, leaving the notification email
    // as the only record. A persistence failure now returns 500 and no
    // notification emails are sent.
    let leadScore = null;
    const supabase = await createClient();
    const { error: insertError } = await supabase.from('inquiries').insert({
      inquiry_type: 'website_inquiry',
      data: { name, email, phone },
      program_interest: program,
      funding_type: funding || null,
      status: 'new',
      source: 'website',
    });
    if (insertError) {
      logger.error('Failed to save inquiry to database:', insertError);
      return NextResponse.json(
        { error: `Failed to submit inquiry. Please call ${PUBLIC_CONTACT_PHONE.display}.` },
        { status: 500 },
      );
    }

    try {
      // Score and store lead
      const nameParts = (name || '').split(' ');
      leadScore = await scoreLead({
        email,
        firstName: nameParts[0] || undefined,
        lastName: nameParts.slice(1).join(' ') || undefined,
        phone,
        programInterest: program,
        hasFunding: !!funding,
      });

      // Update lead in CRM
      await updateLeadScore(supabase, email, {
        email,
        firstName: nameParts[0],
        lastName: nameParts.slice(1).join(' '),
        phone,
        programInterest: program,
        hasFunding: !!funding,
      }).catch(() => {}); // Non-blocking

      logger.info('[inquiry] Lead scored', { email, score: leadScore.total, grade: leadScore.grade });
    } catch (scoringError) {
      // Lead scoring is a CRM side effect, not the inquiry record itself —
      // the inquiry is already persisted above, so a scoring failure stays
      // non-blocking (but is logged, never silently swallowed).
      logger.error('[inquiry] Lead scoring failed (inquiry saved):', scoringError);
    }

    const programSlug = (program || '').toLowerCase().replace(/\s+/g, '-');
    const verifiedFunding = getVerifiedProgramFunding(programSlug);
    const hasVerifiedPublicFunding = Boolean(
      verifiedFunding?.etplListedFor2Exclusive &&
      (verifiedFunding.wioaEligible || verifiedFunding.wrgEligible),
    );
    const programLabel = (program || 'your selected program').replace(/-/g, ' ');
    const firstName = (name || '').split(' ')[0] || name;
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || PLATFORM_DEFAULTS.siteUrl;
    const logoUrl = `${siteUrl}/images/Elevate_for_Humanity_logo_81bf0fab.jpg`;

    const fundingBlock = hasVerifiedPublicFunding
      ? `
        <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:20px;margin:24px 0">
          <p style="margin:0 0 8px;font-size:15px;font-weight:bold;color:#15803d">Program-level funding evidence is on file</p>
          <p style="margin:0;font-size:14px;color:#166534;line-height:1.7">
            <strong>${programLabel}</strong> has a verified program-level funding record.
            This is not a funding award. The responsible agency must confirm your eligibility, covered costs,
            available funds, and written authorization before funded training begins.
          </p>
        </div>
        <h3 style="font-size:16px;font-weight:bold;margin:0 0 12px;color:#1a1a1a">Your Next Steps</h3>
        <ol style="margin:0 0 20px;padding-left:20px;font-size:14px;color:#333;line-height:1.9">
          <li>Visit <a href="https://www.indianacareerconnect.com" style="color:#1a1a1a;font-weight:bold">IndianaCareerConnect.com</a> and create a free account</li>
          <li>Schedule an appointment at your nearest <strong>WorkOne</strong> office</li>
          <li>Tell them you want to enroll in <strong>${programLabel}</strong> at ${PLATFORM_DEFAULTS.orgName}</li>
          <li>Ask the agency to verify this exact program and your individual eligibility</li>
          <li>Do not rely on funding until written authorization identifies the approved program and covered costs</li>
          <li>After authorization, <a href="${siteUrl}/apply/student?program=${programSlug}" style="color:#1a1a1a;font-weight:bold">complete your enrollment application</a></li>
        </ol>
        <p style="font-size:14px;color:#555;line-height:1.7;margin:0 0 20px">
          Not sure if you qualify? Our admissions team can walk you through the eligibility checklist.
          Call us at <a href="tel:${PLATFORM_DEFAULTS.mainPhone}" style="color:#1a1a1a">${PLATFORM_DEFAULTS.mainPhone}</a> or reply to this email.
        </p>`
      : `
        <div style="background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:20px;margin:24px 0">
          <p style="margin:0 0 8px;font-size:15px;font-weight:bold;color:#92400e">ℹ️ Funding for this program</p>
          <p style="margin:0;font-size:14px;color:#78350f;line-height:1.7">
            No public WIOA or Workforce Ready Grant claim is made for <strong>${programLabel}</strong> unless exact
            program-level evidence is recorded in Elevate's canonical funding registry. Review the published self-pay
            options and ask admissions about any separately documented employer, scholarship, or third-party support.
          </p>
        </div>
        <h3 style="font-size:16px;font-weight:bold;margin:0 0 12px;color:#1a1a1a">Your Next Steps</h3>
        <ol style="margin:0 0 20px;padding-left:20px;font-size:14px;color:#333;line-height:1.9">
          <li>Review the exact program tuition and payment disclosure</li>
          <li>Ask admissions about documented payment plans, employer sponsorship, scholarships, or other support</li>
          <li><a href="${siteUrl}/apply/student?program=${programSlug}" style="color:#1a1a1a;font-weight:bold">Complete your enrollment application</a> when you are ready</li>
          <li>Your start date and orientation details are confirmed separately after enrollment requirements are complete</li>
        </ol>
        <p style="font-size:14px;color:#555;line-height:1.7;margin:0 0 20px">
          Questions about cost or payment? Call us at <a href="tel:${PLATFORM_DEFAULTS.mainPhone}" style="color:#1a1a1a">${PLATFORM_DEFAULTS.mainPhone}</a>
          or reply to this email to review the currently documented options.
        </p>`;

    const confirmationHtml = `
      <div style="max-width:600px;margin:0 auto;font-family:Georgia,serif;color:#1a1a1a;background:#ffffff">
        <div style="text-align:center;padding:32px 24px 24px">
          // IMAGE-CONTRACT: allow raw img because legacy markup
          <img src="${logoUrl}" alt="${PLATFORM_DEFAULTS.orgName}" width="160" style="max-width:160px;height:auto" />
        </div>
        <div style="padding:0 32px 32px">
          <h2 style="font-weight:normal;font-size:22px;margin:0 0 20px;color:#1a1a1a">Hi ${firstName},</h2>
          <p style="font-size:15px;line-height:1.7;margin:0 0 16px">
            Thanks for your interest in <strong>${programLabel}</strong> at ${PLATFORM_DEFAULTS.orgName}.
            We received your inquiry and will be in touch shortly.
          </p>
          ${fundingBlock}
          <div style="text-align:center;margin:28px 0">
            <a href="${siteUrl}/apply/student?program=${programSlug}"
               style="display:inline-block;padding:14px 40px;background:#1a1a1a;color:#ffffff;text-decoration:none;border-radius:6px;font-family:Arial,sans-serif;font-weight:bold;font-size:15px">
              Start Your Application
            </a>
          </div>
          <div style="border-top:1px solid #e0e0e0;margin-top:32px;padding-top:20px;text-align:center;font-family:Arial,sans-serif;font-size:12px;color:#999">
            <p style="margin:0 0 4px">${PLATFORM_DEFAULTS.orgName} Career &amp; Technical Institute</p>
            <p style="margin:0 0 4px">${organization.address}</p>
            <p style="margin:0"><a href="${siteUrl}" style="color:#999;text-decoration:underline">${PLATFORM_DEFAULTS.canonicalDomain}</a> &nbsp;|&nbsp; ${PLATFORM_DEFAULTS.mainPhone}</p>
          </div>
        </div>
      </div>`;

    // Send confirmation email to inquirer
    await sendEmail({
      to: email,
      subject: `Your inquiry about ${programLabel} — ${PLATFORM_DEFAULTS.orgName}`,
      html: confirmationHtml,
    });

    // Send notification email to admin
    await sendEmail({
      to: ADMIN_EMAIL,
      subject: `New Inquiry: ${name} - ${program}`,
      html: `
        <h2>New Program Inquiry</h2>
        <table style="border-collapse: collapse; width: 100%;">
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Name</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${name}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Email</strong></td><td style="padding: 8px; border: 1px solid #ddd;"><a href="mailto:${email}">${email}</a></td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Phone</strong></td><td style="padding: 8px; border: 1px solid #ddd;"><a href="tel:${phone}">${phone}</a></td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Program Interest</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${program}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Funding</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${funding || 'Not specified'}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #ddd;"><strong>Submitted</strong></td><td style="padding: 8px; border: 1px solid #ddd;">${new Date().toLocaleString()}</td></tr>
        </table>
        <p style="margin-top: 20px;">
          <a href="mailto:${email}" style="background: #ea580c; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; margin-right: 10px;">Reply to ${name}</a>
          <a href="tel:${phone}" style="background: #ea580c; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px;">Call ${phone}</a>
        </p>
      `,
    });

    // SMS alert via AT&T email-to-SMS gateway (only if configured)
    if (ADMIN_SMS) {
      await sendEmail({
        to: ADMIN_SMS,
        subject: 'Inquiry',
        html: `${name}\n${program}\n${phone}`,
      }).catch((err) => logger.warn('[inquiry] SMS alert failed:', err));
    }

    if (contentType?.includes('application/json')) {
      return NextResponse.json({ success: true });
    }

    return NextResponse.redirect(publicUrl(req, '/inquiry/success', PLATFORM_DEFAULTS.siteUrl), { status: 303 });
  } catch (error) {
    logger.error('Inquiry error:', error);
    return NextResponse.json(
      { error: `Failed to submit inquiry. Please call ${PUBLIC_CONTACT_PHONE.display}.` },
      { status: 500 },
    );
  }
}
export const POST = withApiAudit('/api/inquiry', _POST);
