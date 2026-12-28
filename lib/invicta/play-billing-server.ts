import 'server-only';

import { createSign } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { getSecret } from '@/lib/secrets';
import { activateInvictaSubscription } from './fulfillment';
import { INVICTA_APP_SLUG } from './plans';
import {
  INVICTA_PLAY_PACKAGE_NAME,
  interpretGoogleSubscription,
  playBillingProductById,
  type GoogleSubscriptionResource,
  type InterpretedGoogleSubscription,
} from './play-billing';

/**
 * Server-side Google Play purchase verification for Invicta.
 *
 * The rule the whole flow stands on: NOTHING is granted on the client's
 * word. The client hands over a purchase token; this module asks
 * Google's Android Publisher API what that token actually is, and only
 * Google's answer — an active subscription for one of the three known
 * products, bound to this signed-in user — activates the platform's
 * existing subscription machinery (activateInvictaSubscription: the
 * same user_app_subscriptions row, the same monthly credit grant, the
 * same workspace provisioning the web checkout delivers). There is no
 * parallel Play entitlement system.
 *
 * Credential: a Google Cloud service account JSON stored in the
 * platform vault as GOOGLE_PLAY_SERVICE_ACCOUNT_JSON and invited in
 * Play Console (Users and permissions) for this app. Without it every
 * verification fails closed — purchases grant nothing.
 */

const PLAY_API_BASE = 'https://androidpublisher.googleapis.com/androidpublisher/v3';
const SERVICE_ACCOUNT_SECRET = 'GOOGLE_PLAY_SERVICE_ACCOUNT_JSON';

interface ServiceAccountKey {
  client_email: string;
  private_key: string;
}

let tokenCache: { accessToken: string; expiresAt: number } | null = null;

function base64Url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

async function getGooglePlayAccessToken(): Promise<string | null> {
  if (tokenCache && tokenCache.expiresAt > Date.now() + 60_000) return tokenCache.accessToken;
  const raw = await getSecret(SERVICE_ACCOUNT_SECRET).catch(() => undefined);
  if (!raw) return null;
  let key: ServiceAccountKey;
  try {
    key = JSON.parse(raw) as ServiceAccountKey;
    if (!key.client_email || !key.private_key) return null;
  } catch {
    return null;
  }
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(
    JSON.stringify({
      iss: key.client_email,
      scope: 'https://www.googleapis.com/auth/androidpublisher',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    }),
  );
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claim}`);
  const signature = signer.sign(key.private_key, 'base64url');
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claim}.${signature}`,
    }),
  }).catch(() => null);
  if (!response?.ok) return null;
  const payload = (await response.json().catch(() => null)) as
    | { access_token?: string; expires_in?: number }
    | null;
  if (!payload?.access_token) return null;
  tokenCache = {
    accessToken: payload.access_token,
    expiresAt: Date.now() + (payload.expires_in ?? 3600) * 1000,
  };
  return tokenCache.accessToken;
}

async function playApi(
  method: string,
  path: string,
): Promise<{ status: number; body: GoogleSubscriptionResource | null }> {
  const accessToken = await getGooglePlayAccessToken();
  if (!accessToken) return { status: 0, body: null };
  const response = await fetch(`${PLAY_API_BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${accessToken}` },
  }).catch(() => null);
  if (!response) return { status: 0, body: null };
  const body = response.ok
    ? ((await response.json().catch(() => null)) as GoogleSubscriptionResource | null)
    : null;
  return { status: response.status, body };
}

function subscriptionPath(purchaseToken: string): string {
  return `/applications/${INVICTA_PLAY_PACKAGE_NAME}/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`;
}

export async function fetchGoogleSubscription(
  purchaseToken: string,
): Promise<{ status: number; resource: GoogleSubscriptionResource | null }> {
  const { status, body } = await playApi('GET', subscriptionPath(purchaseToken));
  return { status, resource: body };
}

async function acknowledgeGoogleSubscription(
  playProductId: string,
  purchaseToken: string,
): Promise<boolean> {
  const { status } = await playApi(
    'POST',
    `/applications/${INVICTA_PLAY_PACKAGE_NAME}/purchases/subscriptions/${encodeURIComponent(playProductId)}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`,
  );
  return status >= 200 && status < 300;
}

export type PlayVerifyOutcome =
  | { ok: true; planSlug: string; state: string; granted: boolean; orderId: string | null }
  | {
      ok: false;
      reason:
        | 'unknown_product'
        | 'verification_unavailable'
        | 'not_entitled'
        | 'bound_to_another_account'
        | 'acknowledgement_failed';
      state?: string;
    };

/**
 * Verify one Play purchase against Google and, only if Google confirms
 * an active entitlement for a known product, activate it through the
 * platform's existing subscription machinery. Idempotent per Google
 * order: a replayed verify (client retry, restore pass, RTDN renewal
 * nudge) re-reads Google and re-enters activation under the same
 * fulfillment key, so credits can never double-grant.
 */
export async function verifyAndGrantPlayPurchase(
  db: SupabaseClient<any>,
  input: { userId: string; playProductId: string; purchaseToken: string },
): Promise<PlayVerifyOutcome> {
  const product = playBillingProductById(input.playProductId);
  if (!product) return { ok: false, reason: 'unknown_product' };
  if (!input.purchaseToken || input.purchaseToken.length > 4096) {
    return { ok: false, reason: 'not_entitled', state: 'MISSING_TOKEN' };
  }

  const { status, resource } = await fetchGoogleSubscription(input.purchaseToken);
  if (status === 0) return { ok: false, reason: 'verification_unavailable' };
  if (status !== 200 || !resource) return { ok: false, reason: 'not_entitled', state: `HTTP_${status}` };
  const interpreted: InterpretedGoogleSubscription = interpretGoogleSubscription(
    resource,
    product.playProductId,
  );
  if (!interpreted.grantable || !interpreted.latestOrderId) {
    return { ok: false, reason: 'not_entitled', state: interpreted.state };
  }

  // A purchase token belongs to exactly one platform account. If this
  // token is already bound to a different user, it grants nothing here.
  const { data: bound } = await db
    .from('user_app_subscriptions')
    .select('user_id')
    .eq('app_slug', INVICTA_APP_SLUG)
    .eq('provider_subscription_id', input.purchaseToken)
    .maybeSingle();
  if (bound?.user_id && bound.user_id !== input.userId) {
    logger.error('[invicta/play-billing] purchase token bound to another account', undefined, {
      userId: input.userId,
    });
    return { ok: false, reason: 'bound_to_another_account', state: interpreted.state };
  }

  // Acknowledge BEFORE granting: an unacknowledged purchase is
  // auto-refunded by Google after three days, so an entitlement must
  // never rest on a purchase Google is about to unwind. A failed
  // acknowledgement grants nothing and is safe to retry.
  if (interpreted.acknowledgementPending) {
    const acknowledged = await acknowledgeGoogleSubscription(product.playProductId, input.purchaseToken);
    if (!acknowledged) return { ok: false, reason: 'acknowledgement_failed', state: interpreted.state };
  }

  const periodStart = interpreted.startTime ? new Date(interpreted.startTime) : new Date();
  const { activated } = await activateInvictaSubscription(db, {
    userId: input.userId,
    planSlug: product.planSlug,
    periodStart,
    fulfillmentKey: `invicta-play:${interpreted.latestOrderId}`,
  });

  // Record the Play linkage on the one subscription row: the purchase
  // token is how RTDN events and later restores find this entitlement.
  const { error: linkError } = await db
    .from('user_app_subscriptions')
    .update({
      provider_subscription_id: input.purchaseToken,
      provider_customer_id: interpreted.latestOrderId,
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', input.userId)
    .eq('app_slug', INVICTA_APP_SLUG);
  if (linkError) {
    logger.error('[invicta/play-billing] provider linkage write failed', linkError, {
      userId: input.userId,
    });
  }

  return { ok: true, planSlug: product.planSlug, state: interpreted.state, granted: activated, orderId: interpreted.latestOrderId };
}

/**
 * Apply the lifecycle state Google currently reports for one purchase
 * token. Driven by Real-time developer notifications, which are treated
 * as a nudge only: the state applied here is always re-read from
 * Google's API, never taken from the notification payload, so a forged
 * or replayed notification cannot change an entitlement.
 *
 * - Google says ACTIVE (incl. a renewal's new order): re-run the
 *   verified grant for the owning user (idempotent per order).
 * - Google says EXPIRED, or the purchase was voided/refunded: close the
 *   entitlement (status 'inactive', the platform's own closed state)
 *   at the verified end.
 * - User-cancelled but still inside the paid period: nothing to do —
 *   the recorded period end already bounds access.
 */
export async function applyPlaySubscriptionLifecycle(
  db: SupabaseClient<any>,
  purchaseToken: string,
): Promise<{ applied: string }> {
  const { data: row } = await db
    .from('user_app_subscriptions')
    .select('id, user_id, provider_customer_id')
    .eq('app_slug', INVICTA_APP_SLUG)
    .eq('provider_subscription_id', purchaseToken)
    .maybeSingle();
  if (!row?.user_id) return { applied: 'unknown_token' };

  const { status, resource } = await fetchGoogleSubscription(purchaseToken);
  if (status === 404) {
    // Google no longer knows this purchase (voided/refunded purchases
    // disappear from the API): close the entitlement.
    await db
      .from('user_app_subscriptions')
      .update({ status: 'inactive', current_period_end: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', row.id);
    return { applied: 'closed_voided' };
  }
  if (status !== 200 || !resource) return { applied: 'verification_unavailable' };

  const productId = resource.lineItems?.[0]?.productId ?? '';
  const interpreted = interpretGoogleSubscription(resource, productId);
  if (interpreted.grantable && interpreted.latestOrderId !== row.provider_customer_id) {
    // A new paid period (renewal) under the same token: grant it.
    const outcome = await verifyAndGrantPlayPurchase(db, {
      userId: row.user_id as string,
      playProductId: productId,
      purchaseToken,
    });
    return { applied: outcome.ok === true ? 'renewed' : `renewal_${outcome.reason}` };
  }
  if (interpreted.grantable) return { applied: 'still_active' };
  if (interpreted.state === 'SUBSCRIPTION_STATE_EXPIRED') {
    await db
      .from('user_app_subscriptions')
      .update({
        status: 'inactive',
        current_period_end: interpreted.expiryTime ?? new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', row.id);
    return { applied: 'closed_expired' };
  }
  return { applied: `observed_${interpreted.state}` };
}
