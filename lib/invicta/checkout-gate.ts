import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { extractRequestMetadata } from '@/lib/legal/recordAgreementAcceptance';
import { recordInvictaAddendumAcceptance, recordInvictaAgreementAcceptance } from './agreement';
import { INVICTA_APP_SLUG } from './plans';

export interface InvictaProductMetadata {
  app_slug?: string;
  kind?: 'subscription' | 'credit_pack' | string;
  plan_slug?: string;
  credits?: number;
  /**
   * Which credit purse a credit pack fills: 'work' packs grant to the
   * Browser's purse (lib/invicta/work-packs.ts); absent means the
   * regular purse, as the original packs have always done.
   */
  purse?: 'work' | string;
  /** Autopay-deal unit price in cents (work packs; exactly half the standard price). */
  autopay_price_cents?: number;
}

export function productMetadata(product: {
  metadata?: unknown;
}): InvictaProductMetadata {
  return product.metadata && typeof product.metadata === 'object'
    ? (product.metadata as InvictaProductMetadata)
    : {};
}

export function isInvictaProduct(product: { metadata?: unknown }): boolean {
  return productMetadata(product).app_slug === INVICTA_APP_SLUG;
}

export type InvictaCartGateResult =
  | {
      ok: true;
      hasInvictaItems: boolean;
      acceptanceRecorded: boolean;
      // Declared always-undefined here because the repo tsconfig runs
      // with strictNullChecks off (no discriminant narrowing).
      status?: undefined;
      error?: undefined;
    }
  | { ok: false; status: number; error: string };

/**
 * The purchase-time agreement gate for the store cart. When the cart
 * carries Invicta items (a plan or a credit pack):
 *
 *  - the buyer must be signed in — a wallet and a subscription can only
 *    be granted to an account, so guest checkout cannot buy Invicta;
 *  - the buyer must have accepted the Invicta User Agreement in this
 *    checkout (agreementAccepted), and the acceptance is recorded through
 *    the clickwrap ledger BEFORE any payment session is created;
 *  - the buyer must likewise have accepted the Invicta Terms Addendum in
 *    this checkout (addendumAccepted) — no addendum acceptance, no
 *    Invicta purchase — and that acceptance is recorded through the same
 *    ledger, with the addendum's own type and version, before payment.
 *
 * Carts without Invicta items pass through untouched.
 */
export async function enforceInvictaCartAgreement(
  db: SupabaseClient<any>,
  input: {
    user: { id: string; email?: string | null } | null;
    products: Array<{ metadata?: unknown }>;
    agreementAccepted: unknown;
    addendumAccepted: unknown;
    signerName: string | null;
    headers: Headers;
  },
): Promise<InvictaCartGateResult> {
  const hasInvictaItems = input.products.some(isInvictaProduct);
  if (!hasInvictaItems) {
    return { ok: true, hasInvictaItems: false, acceptanceRecorded: false };
  }
  if (!input.user?.id || !input.user.email) {
    return {
      ok: false,
      status: 401,
      error:
        'Invicta plans and credit packs are delivered to an account. Sign in to buy Invicta — guest checkout cannot receive credits or a subscription.',
    };
  }
  if (input.agreementAccepted !== true) {
    return {
      ok: false,
      status: 400,
      error:
        'Accept the Invicta User Agreement to buy Invicta. Invicta purchases are covered by the Invicta Refund Policy — if we fail it, you don’t pay for it.',
    };
  }
  if (input.addendumAccepted !== true) {
    return {
      ok: false,
      status: 400,
      error:
        'Accept the Invicta Terms Addendum to buy Invicta. The addendum covers the grades of site, credit ceilings and automatic upgrades, business use, and lost work.',
    };
  }
  const { ipAddress, userAgent } = extractRequestMetadata(input.headers);
  const recorded = await recordInvictaAgreementAcceptance(db, {
    userId: input.user.id,
    userEmail: input.user.email,
    userRole: 'customer',
    signerName: input.signerName || input.user.email.split('@')[0],
    ipAddress,
    userAgent,
    context: 'cart_checkout',
  });
  if (!recorded.success) {
    return {
      ok: false,
      status: 500,
      error: 'Your Invicta User Agreement acceptance could not be recorded. No payment was started.',
    };
  }
  const addendumRecorded = await recordInvictaAddendumAcceptance(db, {
    userId: input.user.id,
    userEmail: input.user.email,
    userRole: 'customer',
    signerName: input.signerName || input.user.email.split('@')[0],
    ipAddress,
    userAgent,
    context: 'cart_checkout',
  });
  if (!addendumRecorded.success) {
    return {
      ok: false,
      status: 500,
      error: 'Your Invicta Terms Addendum acceptance could not be recorded. No payment was started.',
    };
  }
  return { ok: true, hasInvictaItems: true, acceptanceRecorded: true };
}
