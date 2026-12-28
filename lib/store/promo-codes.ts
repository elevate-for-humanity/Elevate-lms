import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';

/**
 * Store promo codes — the single server-side source of truth for the
 * promo_codes table, shared by the cart's validate endpoint and the
 * cart-checkout route so a code can never preview as valid and then fail
 * (or worse, pass) differently at payment time.
 *
 * Scope rule for the store cart: a code applies to the whole cart only
 * when its applies_to scope is 'all' (or unset). Program-scoped codes
 * (e.g. 'career_courses') belong to the program enrollment payment flow
 * and are rejected here with a plain message, never silently honored.
 */

export interface StorePromoCode {
  id: string;
  code: string;
  discount_type: string;
  discount_value: number;
  min_purchase: number | null;
  max_uses: number | null;
  current_uses: number;
  valid_from: string | null;
  valid_until: string | null;
  is_active: boolean;
  applies_to: string | null;
}

// NOTE: a plain interface, not a discriminated union — the repo compiles
// with strictNullChecks off, under which discriminant narrowing does not
// fire and union-typed callers fail typecheck.
export interface StorePromoValidation {
  valid: boolean;
  promo?: StorePromoCode;
  discountCents?: number;
  error?: string;
}

export async function validateStorePromoCode(
  db: SupabaseClient,
  rawCode: string,
  grossTotalCents: number,
): Promise<StorePromoValidation> {
  const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
  if (!code) return { valid: false, error: 'Enter a coupon code.' };

  const { data: promo, error } = await db
    .from('promo_codes')
    .select(
      'id,code,discount_type,discount_value,min_purchase,max_uses,current_uses,valid_from,valid_until,is_active,applies_to',
    )
    .eq('code', code)
    .eq('is_active', true)
    .maybeSingle();
  if (error) {
    logger.error('[store/promo] promo lookup failed', error, { code });
    return { valid: false, error: 'Coupon validation is temporarily unavailable.' };
  }
  if (!promo) return { valid: false, error: 'Invalid coupon code.' };

  const now = new Date();
  if (promo.valid_from && new Date(promo.valid_from) > now) {
    return { valid: false, error: 'This coupon is not active yet.' };
  }
  if (promo.valid_until && new Date(promo.valid_until) < now) {
    return { valid: false, error: 'This coupon has expired.' };
  }
  if (promo.max_uses != null && Number(promo.current_uses || 0) >= Number(promo.max_uses)) {
    return { valid: false, error: 'This coupon has reached its usage limit.' };
  }
  const scope = String(promo.applies_to || 'all').toLowerCase();
  if (scope !== 'all') {
    return { valid: false, error: 'This code does not apply to store cart purchases.' };
  }
  const minimumCents = Math.round(Number(promo.min_purchase || 0) * 100);
  if (grossTotalCents < minimumCents) {
    return {
      valid: false,
      error: `Minimum purchase of $${(minimumCents / 100).toFixed(2)} required.`,
    };
  }

  const value = Number(promo.discount_value);
  const discountCents =
    promo.discount_type === 'fixed'
      ? Math.min(grossTotalCents, Math.round(value * 100))
      : Math.min(grossTotalCents, Math.round((grossTotalCents * value) / 100));
  return { valid: true, promo: promo as StorePromoCode, discountCents };
}

/** Fetch a promo row by code without validating it (bookkeeping lookups). */
export async function getStorePromoByCode(
  db: SupabaseClient,
  rawCode: string,
): Promise<StorePromoCode | null> {
  const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
  if (!code) return null;
  const { data } = await db
    .from('promo_codes')
    .select(
      'id,code,discount_type,discount_value,min_purchase,max_uses,current_uses,valid_from,valid_until,is_active,applies_to',
    )
    .eq('code', code)
    .maybeSingle();
  return (data as StorePromoCode) ?? null;
}

/**
 * Record one redemption of a promo code against a settled store order and
 * advance the code's use counter. Called exactly once per paid order —
 * the callers' pending -> paid transition is the idempotency boundary, so
 * a retried finalize never double-counts. Best-effort by design: the
 * order is already settled when this runs, so a bookkeeping failure is
 * logged for repair instead of failing the buyer's completed purchase.
 */
export async function recordStorePromoRedemption(
  db: SupabaseClient,
  input: {
    promo: StorePromoCode;
    userId: string | null;
    email: string | null;
    orderId: string;
    discountCents: number;
  },
): Promise<void> {
  const { error: useError } = await db.from('promo_code_uses').insert({
    promo_code_id: input.promo.id,
    user_id: input.userId,
    email: input.email,
    order_id: input.orderId,
    discount_amount: (input.discountCents / 100).toFixed(2),
  });
  if (useError) {
    logger.error('[store/promo] redemption record failed', useError, {
      orderId: input.orderId,
      code: input.promo.code,
    });
    return;
  }
  const { error: incrementError } = await db
    .from('promo_codes')
    .update({
      current_uses: Number(input.promo.current_uses || 0) + 1,
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.promo.id);
  if (incrementError) {
    logger.error('[store/promo] redemption counter increment failed', incrementError, {
      orderId: input.orderId,
      code: input.promo.code,
    });
  }
}
