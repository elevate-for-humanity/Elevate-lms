import { deliverInternalEmail, escapeMailValue } from '@/lib/email/send-internal';
import { logger } from '@/lib/logger';
import { getErrorContext, normalizeError } from '@/lib/errors/normalize-error';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';

async function _POST(request: NextRequest) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
    if (rateLimited) return rateLimited;
    // Auth: require authenticated user
    const { createClient: createAuthClient } = await import('@/lib/supabase/server');
    const authSupabase = await createAuthClient();
    const {
      data: { session: authSession },
    } = await authSupabase.auth.getSession();
    if (!authSession) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const { intake, agreement } = body;

    if (!intake || !agreement) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    // Validate required intake fields
    if (!intake.shopName || !intake.ownerName || !intake.email || !intake.licenseNumber) {
      return NextResponse.json(
        { error: 'Shop name, owner name, email, and license number are required' },
        { status: 400 },
      );
    }

    // Validate agreement acceptance
    if (!agreement.acceptedName || !agreement.acceptedShopName || !agreement.acceptedEmail) {
      return NextResponse.json({ error: 'Agreement acceptance is required' }, { status: 400 });
    }

    const supabase = await requireAdminClient();
    if (!supabase) {
      return NextResponse.json({ error: 'Database connection unavailable' }, { status: 503 });
    }

    // Get client info for audit
    const userAgent = request.headers.get('user-agent') || '';
    const forwardedFor = request.headers.get('x-forwarded-for');
    const clientIp = forwardedFor?.split(',')[0]?.trim() || '';

    // Insert host shop application
    const { data: application, error: appError } = await supabase
      .from('host_shop_applications')
      .insert({
        shop_name: intake.shopName,
        owner_name: intake.ownerName,
        email: intake.email.toLowerCase(),
        phone: intake.phone || null,
        address: `${intake.address}, ${intake.city}, ${intake.state} ${intake.zip}`,
        license_info: {
          licenseNumber: intake.licenseNumber,
          licenseExpiration: intake.licenseExpiration,
          supervisorName: intake.supervisorName,
          supervisorLicenseNumber: intake.supervisorLicenseNumber,
        },
        intake: intake,
        status: 'submitted',
        submitted_at: new Date().toISOString(),
      })
      .select()
      .maybeSingle();

    if (appError) {
      logger.error('Error inserting host shop application', normalizeError(appError, 'Failed to insert host shop application'), getErrorContext(appError));
      return NextResponse.json({ error: 'Failed to submit application' }, { status: 500 });
    }

    // Insert agreement acceptance
    const { error: agreementError } = await supabase.from('agreement_acceptances').insert({
      subject_type: 'host_shop',
      subject_id: application.id,
      agreement_key: agreement.key,
      agreement_version: agreement.version,
      accepted_name: agreement.acceptedName,
      accepted_email: agreement.acceptedEmail.toLowerCase(),
      accepted_ip: clientIp || null,
      user_agent: userAgent || null,
    });

    if (agreementError) {
      logger.error('Error inserting agreement acceptance', normalizeError(agreementError, 'Failed to insert agreement acceptance'), getErrorContext(agreementError));
      // Don't fail the whole request, application is already saved
    }

    // Send notification email (non-blocking)
    try {
      await deliverInternalEmail({
            to: 'elevate4humanityedu@gmail.com',
            subject: `New Host Shop Application: ${intake.shopName}`,
            html: `
              <h2>New Host Barbershop Application</h2>
              <p><strong>Shop Name:</strong> ${escapeMailValue(intake.shopName)}</p>
              <p><strong>Owner:</strong> ${escapeMailValue(intake.ownerName)}</p>
              <p><strong>Email:</strong> ${escapeMailValue(intake.email)}</p>
              <p><strong>Phone:</strong> ${escapeMailValue(intake.phone || 'Not provided')}</p>
              <p><strong>Address:</strong> ${escapeMailValue(intake.address)}, ${escapeMailValue(intake.city)}, ${escapeMailValue(intake.state)} ${escapeMailValue(intake.zip)}</p>
              <p><strong>License #:</strong> ${escapeMailValue(intake.licenseNumber)}</p>
              <p><strong>Agreement Signed:</strong> Yes (${agreement.key})</p>
              <p><a href="${PLATFORM_DEFAULTS.siteUrl}/portal/admin/host-shops">View in Admin Portal</a></p>
            `,
          });
    } catch (err) {
      logger.error('Unhandled error', err instanceof Error ? err : undefined);
    }

    return NextResponse.json({
      success: true,
      applicationId: application.id,
    });
  } catch (error) {
    logger.error('Host shop enrollment error', normalizeError(error, 'Host shop enrollment failed'), getErrorContext(error));
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
export const POST = withApiAudit('/api/enrollments/host-shop', _POST);
