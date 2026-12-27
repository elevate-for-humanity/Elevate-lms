import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { derivePushScope } from '@/lib/notifications/push-scope';
import { isInvictaPlayRequest, playActionsEnabled } from '@/lib/invicta/play-distribution';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/apps/invicta/play/push-subscription
 *
 * Registers the Play surface's web-push subscription for job-finished
 * notifications (post-approval; flag-gated by INVICTA_PLAY_ACTIONS —
 * while the flag is off this route refuses with 403 and the middleware
 * guard independently blocks Play-referred calls to it).
 *
 * The registering app is derived server-side from Origin/Referer by the
 * platform's own push-scope rules, never trusted from the body: a Play
 * registration resolves to app='marketing' (the Play surface lives on
 * the marketing origin, inside the marketing service worker's scope),
 * and the send side (lib/invicta/play-notifications) is scoped to that
 * same app. A registration that does not arrive as a Play request is
 * refused — the general web registration path is the LMS route.
 */
export async function POST(request: NextRequest) {
  if (!playActionsEnabled()) {
    return NextResponse.json(
      { error: 'Notifications are not available in the Android app yet.' },
      { status: 403, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }
  if (!isInvictaPlayRequest(request.headers)) {
    return NextResponse.json(
      { error: 'This registration is only for the Android app.' },
      { status: 403, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }
  const rateLimited = await applyRateLimit(request, 'contact');
  if (rateLimited) return rateLimited;

  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return NextResponse.json(
      { error: 'AUTH_PROVIDER_UNAVAILABLE', message: 'Authentication verification is temporarily unavailable. Retry shortly.' },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = verifiedSession.user;
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const subscription = await request.json().catch(() => null);
  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    return NextResponse.json({ error: 'Invalid subscription: endpoint and keys required' }, { status: 400 });
  }

  const registration = derivePushScope(request.headers.get('origin'), request.headers.get('referer'));
  if (registration.app !== 'marketing') {
    return NextResponse.json({ error: 'Subscription scope could not be verified.' }, { status: 403 });
  }
  const { error } = await supabase.from('push_subscriptions').upsert(
    {
      user_id: user.id,
      endpoint: subscription.endpoint,
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
      active: true,
      app: registration.app,
      origin: registration.origin,
      scope: registration.scope,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id,endpoint' },
  );
  if (error) {
    return NextResponse.json({ success: false, error: 'Failed to save subscription' }, { status: 500 });
  }
  return NextResponse.json({ success: true, message: 'Subscription saved' });
}
