import { logger } from '@/lib/logger';

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { sendEmail } from '@/lib/email/sendgrid';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const runtime = 'nodejs';
export const maxDuration = 30;

export const dynamic = 'force-dynamic';

async function _POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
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
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const db = await requireAdminClient();
    const { data: profile } = await db
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();

    if (!profile || !['admin', 'super_admin', 'staff', 'org_admin'].includes(profile.role)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { id } = await params;

    // Get application
    const { data: application, error: appError } = await db
      .from('applications')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (appError || !application) {
      return NextResponse.json({ error: 'No matching application was found.' }, { status: 404 });
    }

    const body = await request.json().catch(() => ({}));
    const { reason } = body;

    // Update application status
    const { error: updateError } = await db
      .from('applications')
      .update({
        status: 'rejected',
        notes: reason
          ? `${application.notes || ''}\nRejection reason: ${reason}`
          : application.notes,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);

    if (updateError) {
      return NextResponse.json({ error: 'Failed to reject application' }, { status: 500 });
    }

    // Send rejection email
    await sendEmail({
      to: application.email,
      subject: `Application Update - ${PLATFORM_DEFAULTS.orgName}`,
      html: `
        <h2>Hello ${application.first_name},</h2>
        <p>Thank you for your interest in ${PLATFORM_DEFAULTS.orgName}.</p>
        <p>After reviewing your application, we are unable to offer you admission at this time.</p>
        ${reason ? `<p><strong>Reason:</strong> ${reason}</p>` : ""}
        <p>This decision does not reflect on your potential. We encourage you to:</p>
        <ul>
          <li>Reapply in the future when circumstances change</li>
          <li>Explore other training opportunities in your area</li>
          <li>Contact us if you have questions about this decision</li>
        </ul>
        <p>Questions? Call us at <a href="tel:${PLATFORM_DEFAULTS.mainPhone}">${PLATFORM_DEFAULTS.mainPhone}</a></p>
        <p>Best regards,<br>${PLATFORM_DEFAULTS.orgName} Admissions Team</p>
      `,
    });

    return NextResponse.json({
      success: true,
      applicationId: id,
      status: 'rejected',
    });
  } catch (error) {
    logger.error('Application rejection error:', error);
    return NextResponse.json({ error: 'Failed to reject application' }, { status: 500 });
  }
}
export const POST = withApiAudit('/api/applications/[id]/reject', _POST);
