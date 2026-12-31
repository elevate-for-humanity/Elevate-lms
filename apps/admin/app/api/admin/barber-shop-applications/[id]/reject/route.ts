import { logger } from '@/lib/logger';
import { logAdminAudit, AdminAction } from '@/lib/admin/audit-log';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const rateLimited = await applyRateLimit(request, 'strict');
  if (rateLimited) return rateLimited;

  const { id } = await params;
  const userSupabase = await createClient();
  const verifiedSession = await getVerifiedUser(userSupabase);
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

  const supabase = await requireAdminClient();
  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || !['admin', 'staff'].includes(profile.role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  if (!reason) {
    return NextResponse.json({ error: 'A rejection reason is required' }, { status: 400 });
  }

  const { data: application, error: fetchError } = await supabase
    .from('barbershop_partner_applications')
    .select('id, status, contact_email, contact_name, owner_name, shop_legal_name, internal_notes')
    .eq('id', id)
    .maybeSingle();

  if (fetchError || !application) {
    logger.error('barbershop application fetch error', undefined, { id, detail: fetchError?.message });
    return NextResponse.json({ error: 'Requested application is unavailable' }, { status: 404 });
  }

  if (application.status === 'rejected') {
    return NextResponse.json({ success: true, status: 'rejected', message: 'Already rejected' });
  }

  const now = new Date().toISOString();
  const noteLine = `[${now}] Rejected by admin: ${reason}`;
  const { error: updateError } = await supabase
    .from('barbershop_partner_applications')
    .update({
      status: 'rejected',
      reviewed_by: user.id,
      reviewed_at: now,
      updated_at: now,
      internal_notes: application.internal_notes
        ? `${application.internal_notes}\n${noteLine}`
        : noteLine,
    })
    .eq('id', id);

  if (updateError) {
    logger.error('barbershop application rejection failed', undefined, { id, detail: updateError.message });
    return NextResponse.json({ error: 'Failed to reject application' }, { status: 500 });
  }

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || PLATFORM_DEFAULTS.siteUrl;
  try {
    const { sendEmail } = await import('@/lib/email/sendgrid');
    await sendEmail({
      to: application.contact_email,
      subject: `Update on Your Barbershop Partner Application — ${PLATFORM_DEFAULTS.orgName}`,
      html: `<div style="max-width:600px;margin:0 auto;font-family:Arial,sans-serif;color:#1a1a1a"><p>Hi ${application.contact_name || application.owner_name || 'there'},</p><p>Thank you for applying to partner with the ${PLATFORM_DEFAULTS.orgName} Barber Apprenticeship Program. After review, we are unable to approve <strong>${application.shop_legal_name}</strong> at this time.</p><p><strong>Reason:</strong> ${reason}</p><p>If you believe this was based on incomplete information, or your circumstances change, you are welcome to apply again. Questions? Call us at ${PLATFORM_DEFAULTS.supportPhone} or visit <a href="${siteUrl}">${siteUrl}</a>.</p><p>— ${PLATFORM_DEFAULTS.orgName}</p></div>`,
    });
  } catch (emailErr) {
    logger.warn('Rejection notification email failed (non-fatal)', { id, error: String(emailErr) });
  }

  await logAdminAudit({
    action: AdminAction.APPLICATION_STATUS_CHANGED,
    actorId: user.id,
    entityType: 'barbershop_partner_applications',
    entityId: id,
    metadata: { shop_name: application.shop_legal_name, contact_email: application.contact_email, status: 'rejected', reason },
    req: request,
  }).catch((e) => logger.warn('[barber-reject] Audit log failed', e));

  return NextResponse.json({ success: true, status: 'rejected' });
}
