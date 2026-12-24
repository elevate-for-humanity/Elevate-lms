import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { getErrorContext, normalizeError } from '@/lib/errors/normalize-error';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { derivePushScope } from '@/lib/notifications/push-scope';
export const runtime = 'nodejs';
export const maxDuration = 60;

async function _POST(request: NextRequest) {
  try {
    const rateLimited = await applyRateLimit(request, 'contact');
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

    const subscription = await request.json();

    if (!subscription?.endpoint) {
      return NextResponse.json(
        { error: 'Invalid subscription: endpoint required' },
        { status: 400 },
      );
    }

    // Stamp the registering app server-side (same rule as the PWA alert
    // registration path). This route previously saved no app at all, so
    // every device that registered here was left app='unknown' and was
    // silently excluded from every app-scoped alert send.
    const registration = derivePushScope(
      request.headers.get('origin'),
      request.headers.get('referer'),
    );
    const { error } = await supabase.from('push_subscriptions').upsert(
      {
        user_id: user.id,
        endpoint: subscription.endpoint,
        p256dh: subscription.keys?.p256dh ?? null,
        auth: subscription.keys?.auth ?? null,
        active: true,
        app: registration.app,
        origin: registration.origin,
        scope: registration.scope,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,endpoint' },
    );

    if (error) {
      logger.error('[Notifications] Failed to store push subscription', normalizeError(error, 'Failed to store push subscription'), getErrorContext(error));
      return NextResponse.json(
        { success: false, error: 'Failed to save subscription' },
        { status: 500 },
      );
    }

    return NextResponse.json({ success: true, message: 'Subscription saved' });
  } catch (error) {
    logger.error('[Notifications] Subscribe error', normalizeError(error, 'Subscribe error'), getErrorContext(error));
    return NextResponse.json(
      { success: false, error: 'Failed to save subscription' },
      { status: 500 },
    );
  }
}
export const POST = withApiAudit('/api/notifications/subscribe', _POST);
