import { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { INVICTA_PLAY_PACKAGE_NAME } from '@/lib/invicta/play-billing';
import { applyPlaySubscriptionLifecycle } from '@/lib/invicta/play-billing-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Google Play Real-time developer notifications (RTDN) receiver.
 *
 * Google publishes subscription lifecycle events (renewal, cancel,
 * hold, expiry, revocation) to a Cloud Pub/Sub topic; a push
 * subscription delivers them here. The notification is a NUDGE, never
 * evidence: this handler extracts only the purchase token, then
 * re-reads the subscription's true state from Google's Android
 * Publisher API and applies THAT (lib/invicta/play-billing-server —
 * applyPlaySubscriptionLifecycle). A forged, replayed, or stale
 * notification therefore cannot create, extend, or cut an entitlement:
 * at worst it triggers a re-verification that finds the truth.
 *
 * Setup (owner, Play Console + Google Cloud): create the Pub/Sub topic
 * Google generates under Play Console → Monetization setup → Real-time
 * developer notifications, and a push subscription on it pointing at
 * this URL. Until that exists, renewals still reconcile whenever the
 * customer opens the app (the billing panel restores purchases), so
 * this endpoint is the prompt path, not the only path.
 */

interface RtdnMessage {
  packageName?: string;
  subscriptionNotification?: { purchaseToken?: string; subscriptionId?: string };
  voidedPurchaseNotification?: { purchaseToken?: string; productId?: string };
  testNotification?: unknown;
}

export async function POST(request: NextRequest) {
  const envelope = await request.json().catch(() => null);
  const data = envelope?.message?.data;
  if (typeof data !== 'string') return new NextResponse(null, { status: 204 });

  let message: RtdnMessage | null = null;
  try {
    message = JSON.parse(Buffer.from(data, 'base64').toString('utf8')) as RtdnMessage;
  } catch {
    return new NextResponse(null, { status: 204 });
  }
  if (!message || message.packageName !== INVICTA_PLAY_PACKAGE_NAME) {
    return new NextResponse(null, { status: 204 });
  }
  if (message.testNotification) return new NextResponse(null, { status: 204 });

  const purchaseToken =
    message.subscriptionNotification?.purchaseToken ??
    message.voidedPurchaseNotification?.purchaseToken;
  if (!purchaseToken) return new NextResponse(null, { status: 204 });

  try {
    const db = (await requireAdminClient()) as SupabaseClient<any>;
    const { applied } = await applyPlaySubscriptionLifecycle(db, purchaseToken);
    logger.info('[invicta/play-billing] RTDN lifecycle applied', { applied });
    if (applied === 'verification_unavailable') {
      // Transient: ask Pub/Sub to redeliver rather than dropping the event.
      return new NextResponse(null, { status: 503 });
    }
  } catch (cause) {
    logger.error('[invicta/play-billing] RTDN handling failed', cause);
    return new NextResponse(null, { status: 503 });
  }
  return new NextResponse(null, { status: 204 });
}
