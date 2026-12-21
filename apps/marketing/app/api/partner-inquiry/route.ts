// PUBLIC ROUTE: public partner inquiry form

import { NextRequest, NextResponse } from 'next/server';
import { parseBody } from '@/lib/api-helpers';
import { createClient } from '@/lib/supabase/server';
import { sendEmail } from '@/lib/email/sendgrid';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { logger } from '@/lib/logger';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
export const runtime = 'nodejs';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

async function _POST(request: NextRequest) {
  try {
    const rateLimited = await applyRateLimit(request, 'strict');
    if (rateLimited) return rateLimited;

    const data = await parseBody<Record<string, any>>(request);
    const fullName = String(data.fullName ?? '').trim();
    const email = String(data.email ?? '').trim();
    if (!fullName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json(
        { success: false, error: 'Enter your full name and a valid email address so we can record and answer your inquiry.' },
        { status: 400 },
      );
    }
    data.fullName = fullName;
    data.email = email;
    const supabase = await createClient();

    // Store in database
    const { error: dbError } = await supabase.from('partner_inquiries').insert({
      full_name: data.fullName,
      organization: data.organization,
      email: data.email,
      phone: data.phone,
      relationship_type: data.relationshipType,
      resources: data.resources,
      seeking: data.seeking,
      written_agreement: data.writtenAgreement,
      additional_info: data.additionalInfo,
      ip_acknowledged: true,
      submitted_at: new Date().toISOString(),
    });

    const dbSaved = !dbError;
    if (dbError) {
      // The staff notification email below is the fallback record. If that
      // also fails, the inquiry exists nowhere and success must not be claimed.
      logger.error('[partner-inquiry] Database insert failed:', dbError);
    }

    // Send notification email
    let staffEmailSent = false;
    try {
      await sendEmail({
        to: process.env.NOTIFY_EMAIL_TO || 'elevate4humanityedu@gmail.com',
        subject: `New Partner Inquiry: ${data.fullName} (${data.relationshipType})`,
        html:
          `<p><strong>Name:</strong> ${data.fullName}<br>` +
          `<strong>Org:</strong> ${data.organization || '-'}<br>` +
          `<strong>Email:</strong> ${data.email}<br>` +
          `<strong>Phone:</strong> ${data.phone || '-'}<br>` +
          `<strong>Relationship:</strong> ${data.relationshipType}</p>` +
          `<p><strong>Value:</strong><br>${data.resources}</p>` +
          `<p><strong>Seeking:</strong> ${data.seeking}<br>` +
          `<strong>Agreement Ack:</strong> ${data.writtenAgreement}</p>` +
          `<p><strong>Additional Info:</strong><br>${data.additionalInfo || '-'}</p>`,
      });
      staffEmailSent = true;

      // SMS alert via AT&T email-to-SMS gateway (only if configured)
      if (process.env.ADMIN_SMS_GATEWAY) {
        await sendEmail({
          to: process.env.ADMIN_SMS_GATEWAY,
          subject: 'Partner',
          html: `${data.fullName}\n${data.organization || ''}\n${data.relationshipType}`,
        }).catch((err) => logger.warn('[partner-inquiry] SMS alert failed:', err));
      }

      // Auto-reply to submitter
      await sendEmail({
        to: data.email,
        subject: `We received your partner inquiry | ${PLATFORM_DEFAULTS.orgName}`,
        html:
          `<p>Thank you for your inquiry.</p>` +
          `<p>We review requests through our structured process to protect participants and platform integrity. ` +
          `If there is alignment, our team will follow up with next steps.</p>` +
          `<p>— ${PLATFORM_DEFAULTS.orgName}</p>`,
      });
    } catch (emailError) {
      logger.error(
        '[partner-inquiry] Email failed:',
        emailError instanceof Error ? emailError : undefined,
      );
    }

    if (!dbSaved && !staffEmailSent) {
      return NextResponse.json(
        { success: false, error: 'We could not record your inquiry. Please try again or contact us directly.' },
        { status: 500 },
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    // Error: $1
    return NextResponse.json({ error: 'Failed to process inquiry' }, { status: 500 });
  }
}
export const POST = withApiAudit('/api/partner-inquiry', _POST);
