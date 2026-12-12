import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import webpush from 'web-push';
import { logger } from '@/lib/logger';
import { getErrorContext, normalizeError } from '@/lib/errors/normalize-error';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const runtime = 'nodejs';
export const maxDuration = 60;

// Configure web-push with VAPID keys
// In production, these should be in environment variables
const vapidPublicKey = process.env.VAPID_PUBLIC_KEY || '';
const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY || '';
const vapidSubject = process.env.VAPID_SUBJECT || 'mailto:info@elevateforhumanity.org';

if (vapidPublicKey && vapidPrivateKey) {
  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
}

async function _POST(request: NextRequest) {
  try {
    const rateLimited = await applyRateLimit(request, 'strict');
    if (rateLimited) return rateLimited;

    const { subscription, notification } = await request.json();

    if (!subscription || !notification) {
      return NextResponse.json(
        { success: false, error: 'Missing subscription or notification data' },
        { status: 400 },
      );
    }

    // Send push notification
    await webpush.sendNotification(subscription, JSON.stringify(notification));

    // Log notification to database
    try {
      const supabase = await createClient();
      const verifiedSession = await getVerifiedUser(supabase);
      const user = verifiedSession.user;
      await supabase
        .from('push_notification_send_log')
        .insert({
          sender_id: user?.id,
          title: notification.title,
          body: notification.body,
          url: notification.url,
          sent_at: new Date().toISOString(),
          status: 'sent',
        })
        .then(()=>{}, ()=>{});
    } catch (err) {
      logger.error('Unhandled error', normalizeError(err, 'Failed to log push notification'), getErrorContext(err));
    }

    return NextResponse.json({
      success: true,
      message: 'Notification sent',
    });
  } catch (error) {
    logger.error('[Notifications] Send error', normalizeError(error, 'Send error'), getErrorContext(error));
    return NextResponse.json(
      { success: false, error: 'Failed to send notification' },
      { status: 500 },
    );
  }
}
export const POST = withApiAudit('/api/notifications/send', _POST);
