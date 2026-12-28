import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { grantInvictaCredits, grantInvictaWorkCredits } from './credits';
import { ensureInvictaWorkspace } from './provisioning';
import { getInvictaPlan, INVICTA_APP_SLUG } from './plans';
import { productMetadata } from './checkout-gate';

function addOneMonth(from: Date): Date {
  const next = new Date(from);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return next;
}

async function alreadyGranted(
  db: SupabaseClient<any>,
  userId: string,
  idempotencyKey: string,
): Promise<boolean> {
  const { data } = await db
    .from('user_app_credit_ledger')
    .select('id')
    .eq('user_id', userId)
    .eq('app_slug', INVICTA_APP_SLUG)
    .contains('metadata', { idempotency_key: idempotencyKey })
    .limit(1)
    .maybeSingle();
  return Boolean(data?.id);
}

/**
 * Grant a plan's monthly credit allowance. Idempotent by key: the ledger
 * row the grant writes is the receipt, and a replay finds it and stops.
 */
export async function grantInvictaMonthlyCredits(
  db: SupabaseClient<any>,
  input: { userId: string; planSlug: string; idempotencyKey: string },
): Promise<{ granted: boolean; balance: number | null }> {
  const plan = await getInvictaPlan(db, input.planSlug);
  if (!plan) throw new Error(`Invicta plan ${input.planSlug} is not in the catalog.`);
  if (plan.creditsMonthly <= 0) return { granted: false, balance: null };
  if (await alreadyGranted(db, input.userId, input.idempotencyKey)) {
    return { granted: false, balance: null };
  }
  const { balance } = await grantInvictaCredits(db, {
    userId: input.userId,
    credits: plan.creditsMonthly,
    operation: 'subscription_credit_grant',
    source: 'subscription',
    idempotencyKey: input.idempotencyKey,
    metadata: { plan_slug: plan.slug },
  });
  return { granted: true, balance };
}

/**
 * Activate (or extend) the buyer's Invicta app subscription for a paid
 * plan and grant the monthly allowance. Used by the store-order paths
 * (cart purchases); the dedicated Invicta checkout rides the
 * individual_app_subscription RPC for activation and only needs the
 * credit grant (grantInvictaMonthlyCredits). The fulfillment key makes
 * the whole activation replay-safe: a retried delivery sees the ledger
 * receipt and changes nothing.
 */
export async function activateInvictaSubscription(
  db: SupabaseClient<any>,
  input: {
    userId: string;
    planSlug: string;
    periodStart: Date;
    fulfillmentKey: string;
  },
): Promise<{ activated: boolean }> {
  const plan = await getInvictaPlan(db, input.planSlug);
  if (!plan) throw new Error(`Invicta plan ${input.planSlug} is not in the catalog.`);
  if (await alreadyGranted(db, input.userId, input.fulfillmentKey)) {
    return { activated: false };
  }

  const { data: existing } = await db
    .from('user_app_subscriptions')
    .select('id, current_period_start, current_period_end')
    .eq('user_id', input.userId)
    .eq('app_slug', INVICTA_APP_SLUG)
    .maybeSingle();

  const existingEnd = existing?.current_period_end
    ? new Date(existing.current_period_end)
    : null;
  const base =
    existingEnd && existingEnd.getTime() > input.periodStart.getTime()
      ? existingEnd
      : input.periodStart;
  const periodStart = existing?.current_period_start
    ? new Date(existing.current_period_start)
    : input.periodStart;
  const periodEnd = addOneMonth(base);
  const now = new Date().toISOString();

  const values = {
    user_id: input.userId,
    app_slug: INVICTA_APP_SLUG,
    plan: plan.slug,
    status: 'active',
    trial_ends_at: null,
    current_period_start: periodStart.toISOString(),
    current_period_end: periodEnd.toISOString(),
    updated_at: now,
  };
  const result = existing?.id
    ? await db.from('user_app_subscriptions').update(values).eq('id', existing.id)
    : await db.from('user_app_subscriptions').insert(values);
  if (result.error) {
    throw new Error(`Invicta subscription activation failed: ${result.error.message}`);
  }

  await grantInvictaMonthlyCredits(db, {
    userId: input.userId,
    planSlug: plan.slug,
    idempotencyKey: input.fulfillmentKey,
  });

  // Auto-provision the customer's OWN GitHub repo + Supabase project in
  // their connected accounts (strict isolation, Dec 24, 2026).
  // Best-effort + ledger-recorded by design: ensureInvictaWorkspace
  // never throws, and a provisioning failure must never roll back a
  // paid activation — the workspace row carries the error and a later
  // ensure call resumes where it stopped.
  await ensureInvictaWorkspace(db, input.userId, 'subscription');

  return { activated: true };
}

export interface InvictaOrderItem {
  product_id: string;
  slug: string;
  quantity: number;
}

/**
 * Fulfill the Invicta items of a verified-paid store order: credit packs
 * grant their credits; plan products activate the subscription and its
 * monthly allowance. Every grant is ledger-written and keyed by the
 * order, so the PayPal finalize retry path and the QuickBooks outbox can
 * both call this safely. Returns human-readable failures — a payment that
 * records without delivering is a defect, so callers surface these
 * instead of reporting success.
 */
export async function fulfillInvictaStoreOrderItems(
  db: SupabaseClient<any>,
  input: { userId: string | null; orderId: string; items: InvictaOrderItem[] },
): Promise<string[]> {
  if (!input.userId || !input.items.length) return [];
  const productIds = [...new Set(input.items.map((item) => item.product_id).filter(Boolean))];
  if (!productIds.length) return [];
  const { data: products, error } = await db
    .from('products')
    .select('id, slug, metadata')
    .in('id', productIds);
  if (error) return [`invicta fulfillment: ${error.message}`];
  const byId = new Map((products ?? []).map((row: any) => [row.id, row]));

  const failures: string[] = [];
  for (const item of input.items) {
    const product = byId.get(item.product_id);
    if (!product) continue;
    const metadata = productMetadata(product);
    if (metadata.app_slug !== INVICTA_APP_SLUG) continue;
    const key = `invicta-order:${input.orderId}:${item.product_id}`;
    try {
      if (metadata.kind === 'credit_pack') {
        const credits = (typeof metadata.credits === 'number' ? metadata.credits : 0) *
          Math.max(1, Math.trunc(item.quantity || 1));
        if (credits <= 0) {
          failures.push(`${item.slug}: credit pack carries no credit amount`);
          continue;
        }
        if (metadata.purse === 'work') {
          // Work-credit packs fill the Browser's purse ONLY (owner
          // rulings, Dec 28, 2026): the grant goes through the work
          // wallet under its own operation, so a work-pack purchase
          // can never land in — or be spent from — the regular purse.
          await grantInvictaWorkCredits(db, {
            userId: input.userId,
            credits,
            operation: 'work_credit_pack_purchase',
            source: 'purchase',
            idempotencyKey: key,
            metadata: { order_id: input.orderId, product_slug: item.slug, purse: 'work' },
          });
        } else {
          await grantInvictaCredits(db, {
            userId: input.userId,
            credits,
            operation: 'credit_pack_purchase',
            source: 'purchase',
            idempotencyKey: key,
            metadata: { order_id: input.orderId, product_slug: item.slug },
          });
        }
      } else if (metadata.kind === 'subscription' && metadata.plan_slug) {
        await activateInvictaSubscription(db, {
          userId: input.userId,
          planSlug: metadata.plan_slug,
          periodStart: new Date(),
          fulfillmentKey: key,
        });
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      failures.push(`${item.slug}: ${message}`);
      logger.error('[invicta/fulfillment] item fulfillment failed', cause, {
        orderId: input.orderId,
        productId: item.product_id,
      });
    }
  }
  return failures;
}

/**
 * Monthly-allowance grant for the dedicated Invicta checkout path: the
 * apply_paid_individual_app_subscription RPC activates the subscription
 * from the verified paid invoice; this grants the plan's credits for the
 * same invoice. Keyed by invoice id, so first purchase and every renewal
 * invoice each grant exactly once.
 */
export async function grantInvictaCreditsForPaidInvoice(
  db: SupabaseClient<any>,
  billingInvoiceId: string,
): Promise<void> {
  const { data: invoice, error } = await db
    .from('billing_invoices')
    .select('id, status, fulfillment_type, fulfillment_payload')
    .eq('id', billingInvoiceId)
    .maybeSingle();
  if (error || !invoice) {
    throw new Error('Paid Invicta invoice could not be loaded for credit grant.');
  }
  if (invoice.status !== 'paid' || invoice.fulfillment_type !== 'individual_app_subscription') {
    return;
  }
  const payload = (invoice.fulfillment_payload ?? {}) as Record<string, unknown>;
  if (payload.app_slug !== INVICTA_APP_SLUG) return;
  const userId = typeof payload.user_id === 'string' ? payload.user_id : null;
  const planSlug = typeof payload.plan_id === 'string' ? payload.plan_id : null;
  if (!userId || !planSlug) {
    throw new Error('Paid Invicta invoice is missing its buyer or plan.');
  }
  await grantInvictaMonthlyCredits(db, {
    userId,
    planSlug,
    idempotencyKey: `invicta-invoice:${billingInvoiceId}`,
  });

  // Auto-provision the customer's OWN GitHub repo + Supabase project in
  // their connected accounts (strict isolation, Dec 24, 2026).
  // Best-effort + ledger-recorded by design: ensureInvictaWorkspace
  // never throws, and a provisioning failure must never roll back a
  // paid activation — the workspace row carries the error and a later
  // ensure call resumes where it stopped. This is the same call
  // activateInvictaSubscription makes on the store-order path; the
  // dedicated checkout path previously granted credits without it.
  await ensureInvictaWorkspace(db, userId, 'subscription');
}
