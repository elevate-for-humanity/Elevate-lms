import { NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logAdminAudit, AdminAction } from '@/lib/admin/audit-log';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { requireApiAuth } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { smsService } from '@/lib/notifications/sms';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const runtime = 'nodejs';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

async function sendSMS(phone: string, message: string): Promise<boolean> {
  const result = await smsService.send({ to: phone, message, metadata: { source: 'admin_application_reminder' } });
  return result.success;
}

async function _POST(req: Request) {
  try {
    const rateLimited = await applyRateLimit(req, 'api');
    if (rateLimited) return rateLimited;

    let actorId = '';
    try {
      await requireApiAuth();
      const userClient = await createClient();
      const verifiedSession = await getVerifiedUser(userClient);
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
      const { data: profile } = await userClient
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .maybeSingle();
      if (!profile?.role || !['admin', 'staff'].includes(profile.role)) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }
      actorId = user.id;
    } catch {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const { application_id, reminder_type } = body;

    if (!application_id || !reminder_type) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const supabase = await requireAdminClient();

    const { data: app, error: appError } = await supabase
      .from('applications')
      .select(
        `
        id,
        first_name,
        phone,
        contact_preference,
        application_checklist (
          workone_appointment_date,
          workone_location
        )
      `,
      )
      .eq('id', application_id)
      .maybeSingle();

    if (appError || !app) {
      return NextResponse.json({ error: 'Requested application is unavailable' }, { status: 404 });
    }

    if (app.contact_preference !== 'Text Message') {
      return NextResponse.json({ message: 'Contact preference is not SMS' }, { status: 200 });
    }

    let message = '';
    const checklist = app.application_checklist?.[0];

    switch (reminder_type) {
      case 'workone_24hr':
        message = `Reminder: You have a WorkOne appointment tomorrow${
          checklist?.workone_appointment_date ? ` at ${checklist.workone_appointment_date}` : ''
        }. Please attend and tell them you are enrolling with ${PLATFORM_DEFAULTS.orgName}. Call ${PLATFORM_DEFAULTS.supportPhone} if you need help.`;
        break;
      case 'workone_2hr':
        message = `Reminder: Your WorkOne appointment is in 2 hours${
          checklist?.workone_location ? ` at ${checklist.workone_location}` : ''
        }. Tell them you are enrolling with ${PLATFORM_DEFAULTS.orgName}.`;
        break;
      case 'workone_followup':
        message = `Hi ${app.first_name}, we noticed you haven't attended your WorkOne appointment yet. Please call us at ${PLATFORM_DEFAULTS.supportPhone} if you need help rescheduling.`;
        break;
      case 'icc_reminder':
        message = `Hi ${app.first_name}, please create your account at IndianaCareerConnect.com and schedule your WorkOne appointment. Call ${PLATFORM_DEFAULTS.supportPhone} if you need help.`;
        break;
      default:
        return NextResponse.json({ error: 'Invalid reminder type' }, { status: 400 });
    }

    const sent = await sendSMS(app.phone, message);

    await supabase.from('sms_reminders').insert({
      application_id: app.id,
      reminder_type,
      status: sent ? 'sent' : 'failed',
    });

    if (sent) {
      await logAdminAudit({
        action: AdminAction.REMINDER_SENT,
        actorId,
        entityType: 'sms_reminders',
        entityId: app.id,
        metadata: { reminder_type, phone_last4: app.phone?.slice(-4) },
        req,
      });
    }

    return NextResponse.json({
      success: sent,
      message: sent ? 'Reminder sent' : 'Failed to send reminder',
    });
  } catch {
    return NextResponse.json({ error: 'Failed to send reminder' }, { status: 500 });
  }
}
export const POST = withApiAudit('/api/admin/send-reminder', _POST);
