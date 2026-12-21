// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const mocks = vi.hoisted(() => ({ createManualInvoice: vi.fn() }));
vi.mock('@/lib/email/sendgrid', () => ({ sendEmail: async () => ({ success: true }) }));
vi.mock('@/lib/billing/providers/quickbooks', () => ({
  createQuickBooksBillingProvider: () => ({ createManualInvoice: mocks.createManualInvoice }),
}));

import { cleaningInvoice } from '@/lib/cleaning/billing';
import { cleaningQuote, CLEANING_MEMBERSHIP } from '@/lib/cleaning/pricing';
import { prepareCleaningSiteConfig } from '@/lib/cleaning/site-config';
import { applyCleaningCommerceConfig } from '@/lib/cleaning/apply-site-config';
import { dunningStageFor, daysOverdue, processFailedRenewals } from '@/lib/billing/dunning';
import { generateDueBillingInvoices } from '@/lib/billing/handlers/generate-billing-invoices';
import { ensureStoreOrderSubscriptionSchedules } from '@/lib/billing/subscription-schedules';
import { reportPayPalNotConfigured } from '@/lib/billing/recurring-sweep';
import { isPurchasableCartProduct, isSubscriptionCartProduct } from '@/lib/store/cart-product';
import type { TenantSiteConfig } from '@/lib/tenant/site-types';

/** Minimal PostgREST-shaped fake: eq/in/lt/not filters, insert/update/delete. */
function fakeDb(tables: Record<string, any[]>) {
  const rpcCalls: Array<{ name: string; args: any }> = [];
  function builder(table: string) {
    const filters: Array<(row: any) => boolean> = [];
    let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let payload: any = null;
    const rows = () => (tables[table] ??= []);
    const matched = () => rows().filter((row) => filters.every((f) => f(row)));
    const q: any = {
      select: () => q,
      insert: (value: any) => { op = 'insert'; payload = value; return q; },
      update: (value: any) => { op = 'update'; payload = value; return q; },
      delete: () => { op = 'delete'; return q; },
      eq: (col: string, val: any) => { filters.push((r) => r[col] === val); return q; },
      neq: (col: string, val: any) => { filters.push((r) => r[col] !== val); return q; },
      in: (col: string, vals: any[]) => { filters.push((r) => vals.includes(r[col])); return q; },
      lt: (col: string, val: any) => { filters.push((r) => r[col] < val); return q; },
      lte: (col: string, val: any) => { filters.push((r) => r[col] <= val); return q; },
      not: (col: string, _op: string, val: any) => { filters.push((r) => (val === null ? r[col] != null : r[col] !== val)); return q; },
      order: () => q,
      limit: () => q,
      maybeSingle: async () => {
        if (op === 'insert') {
          if (payload.dedupe_key && rows().some((r) => r.dedupe_key === payload.dedupe_key))
            return { data: null, error: { code: '23505', message: 'duplicate key' } };
          const row = { id: `row-${rows().length + 1}`, ...payload };
          rows().push(row);
          return { data: row, error: null };
        }
        if (op === 'update') {
          const found = matched();
          found.forEach((r) => Object.assign(r, payload));
          return { data: found[0] ?? null, error: null };
        }
        return { data: matched()[0] ?? null, error: null };
      },
      then: (resolve: any) => {
        if (op === 'update') matched().forEach((r) => Object.assign(r, payload));
        if (op === 'delete') tables[table] = rows().filter((r) => !matched().includes(r));
        if (op === 'insert') rows().push({ id: `row-${rows().length + 1}`, ...payload });
        resolve({ data: matched(), error: null });
      },
    };
    return q;
  }
  return {
    tables,
    rpcCalls,
    from: (table: string) => builder(table),
    rpc: async (name: string, args: any) => {
      rpcCalls.push({ name, args });
      return { data: { website: { id: args.p_website_id } }, error: null };
    },
  };
}

describe('cleaning invoice gate', () => {
  it('issues an invoice with no eligible provider and no readiness pre-block', async () => {
    mocks.createManualInvoice.mockResolvedValue({ paymentUrl: 'https://pay.intuit.com/x' });
    const db = { from: () => { throw new Error('must not query providers/readiness'); } };
    const result = await cleaningInvoice(db, {
      key: 'k', email: 'a@example.com', name: 'A', amount: 1900, type: 'cleaning_membership', recordId: 'm1',
    });
    expect(result.checkoutUrl).toBe('https://pay.intuit.com/x');
    expect(mocks.createManualInvoice).toHaveBeenCalledWith(expect.objectContaining({
      fulfillment: expect.objectContaining({ type: 'cleaning_membership' }),
    }));
  });
});

describe('cleaning discount QA proof', () => {
  it('applies 10% automatically, capped at $50 per paid month, provider pay intact', () => {
    const quote = cleaningQuote({ providerHourlyCents: 3000, cleanerHours: 3, member: true });
    expect(quote).toEqual({
      providerPayCents: 9000, basePriceCents: 12000, discountCents: 1200,
      customerPriceCents: 10800, platformGrossCents: 1800,
    });
    // Cap: $50 total, minus savings already reserved/consumed this period.
    expect(cleaningQuote({ providerHourlyCents: 20000, cleanerHours: 10, member: true }).discountCents)
      .toBe(CLEANING_MEMBERSHIP.monthlySavingsCapCents);
    expect(cleaningQuote({ providerHourlyCents: 3000, cleanerHours: 3, member: true, usedSavingsCents: 4500 }).discountCents).toBe(500);
    expect(cleaningQuote({ providerHourlyCents: 3000, cleanerHours: 3, member: false }).discountCents).toBe(0);
    // Fee recovery point advertised to members.
    expect(CLEANING_MEMBERSHIP.monthlyPriceCents / (CLEANING_MEMBERSHIP.discountBps / 10000)).toBe(19000);
  });
  it('server quote reserves the discount in the ledger only for a paid period', () => {
    const sql = readFileSync(join(process.cwd(), 'supabase/migrations/20261123072641_cleaning_membership_jobs_ledger.sql'), 'utf8');
    expect(sql).toContain("bi.status='paid'");
    expect(sql).toContain('insert into cleaning_discount_ledger');
    expect(sql).toContain("raise exception 'Verified membership payment required'");
  });
});

describe('cleaning commerce config apply', () => {
  const base = {
    homepage: { heroTitle: 'Cleaning', heroCtaHref: '/contact' },
    branding: { primaryColor: '#123456' },
    pages: [{ id: 'join', slug: '/join-network', title: 'Apply', sections: [{ id: 'f', type: 'contact_form', content: { fields: [{ name: 'email' }] } }] }],
    meta: {},
  } as unknown as TenantSiteConfig;

  it('prepareCleaningSiteConfig enableCommerce is idempotent and adds membership/booking', () => {
    const once = prepareCleaningSiteConfig(base, true);
    expect(prepareCleaningSiteConfig(once, true)).toEqual(once);
    expect(once.meta?.cleaningNetworkEnabled).toBe(true);
    expect(once.pages?.map((p) => p.slug)).toContain('/memberships');
    expect(once.pages?.map((p) => p.slug)).toContain('/book-cleaning');
  });

  it('applies once through the publish RPC, then no-ops; divergent draft is refused', async () => {
    const site = {
      id: 'e0fcb1f1-33f8-4b2c-abeb-ec8e0a819231', user_id: 'owner', site_name: '2Exclusive',
      subdomain: '2exclusive-platinum-cleaning', site_config: structuredClone(base),
      is_published: true, updated_at: '2026-12-12T00:00:00Z',
    };
    const db = fakeDb({
      user_websites: [site],
      website_publications: [{
        website_id: site.id, subdomain: site.subdomain, site_name: '2Exclusive',
        site_config: structuredClone(base),
      }],
    });
    expect(await applyCleaningCommerceConfig(db)).toEqual({ applied: true, alreadyApplied: false });
    expect(db.rpcCalls[0].name).toBe('save_website_builder_site');
    expect(db.rpcCalls[0].args.p_publish).toBe(true);
    expect(db.rpcCalls[0].args.p_site_config.meta.cleaningNetworkEnabled).toBe(true);

    const applied = prepareCleaningSiteConfig(base, true);
    site.site_config = structuredClone(applied);
    db.tables.website_publications[0].site_config = structuredClone(applied);
    expect(await applyCleaningCommerceConfig(db)).toEqual({ applied: false, alreadyApplied: true });
    expect(db.rpcCalls).toHaveLength(1);

    site.site_config = { ...structuredClone(applied), meta: { draftOnly: true } } as any;
    const refused = await applyCleaningCommerceConfig(db);
    expect(refused.applied).toBe(false);
    expect(refused.reason).toBe('cleaning_draft_diverges_from_published');
    expect(db.rpcCalls).toHaveLength(1);
  });
});

describe('subscription cart items', () => {
  it('are purchasable while approval/dedicated offers stay out', () => {
    const monthly = { slug: 'monthly-core', is_active: true, billing_type: 'subscription', recurring_interval: 'month', type: 'subscription' };
    expect(isSubscriptionCartProduct(monthly)).toBe(true);
    expect(isPurchasableCartProduct(monthly)).toBe(true);
    expect(isPurchasableCartProduct({ ...monthly, requires_approval: true })).toBe(false);
    expect(isPurchasableCartProduct({ slug: 'x', is_active: true, billing_type: 'one_time', type: 'digital' })).toBe(true);
  });

  it('creates a billing_schedule on verified payment, idempotently, never resurrecting a cancel', async () => {
    const db = fakeDb({
      billing_invoices: [{
        id: 'inv1', status: 'paid', paid_at: '2026-12-12T10:00:00Z', customer_email: 'a@example.com',
        fulfillment_type: 'store_order', fulfillment_payload: { store_order_id: 'ord1' },
      }],
      store_orders: [{
        id: 'ord1', user_id: 'user1', status: 'paid',
        items: [
          { product_id: 'p1', slug: 'monthly-core', name: 'Monthly Core', unit_price_cents: 75000, quantity: 1, type: 'subscription' },
          { product_id: 'p2', slug: 'workbook', name: 'Workbook', unit_price_cents: 9000, quantity: 1, type: 'digital' },
        ],
      }],
      products: [
        { id: 'p1', slug: 'monthly-core', name: 'Monthly Core', billing_type: 'subscription', type: 'subscription', recurring_interval: 'month' },
        { id: 'p2', slug: 'workbook', name: 'Workbook', billing_type: 'one_time', type: 'digital', recurring_interval: null },
      ],
      billing_schedules: [],
    });
    expect(await ensureStoreOrderSubscriptionSchedules(db, 'inv1')).toEqual({ schedules: 1, skipped: 1 });
    const schedule = db.tables.billing_schedules[0];
    expect(schedule).toMatchObject({
      customer_external_key: 'user:user1', canonical_product_key: 'store-subscription-monthly-core',
      amount_cents: 75000, cadence: 'monthly', next_invoice_date: '2027-01-12',
      status: 'active', collection_mode: 'manual_invoice', fulfillment_type: 'store_subscription_renewal',
    });
    // Replay: same invoice, still one row.
    await ensureStoreOrderSubscriptionSchedules(db, 'inv1');
    expect(db.tables.billing_schedules).toHaveLength(1);
    // Buyer cancels after payment; replaying the old invoice must not resurrect.
    schedule.status = 'canceled';
    schedule.store_checkout_invoice_id = 'older-invoice';
    schedule.updated_at = '2026-12-20T00:00:00Z';
    expect(await ensureStoreOrderSubscriptionSchedules(db, 'inv1')).toEqual({ schedules: 0, skipped: 2 });
    expect(schedule.status).toBe('canceled');
  });
});

describe('recurring invoice generation', () => {
  it('generates due subscription renewals and advances past elapsed periods', async () => {
    const db = fakeDb({
      billing_schedules: [{
        id: 's1', provider: 'quickbooks', collection_mode: 'manual_invoice', status: 'active',
        next_invoice_date: '2026-10-01', cadence: 'monthly', amount_cents: 1900,
        customer_external_key: 'cleaning-member:m1', customer_name: 'A', customer_email: 'a@example.com',
        canonical_product_key: 'cleaning-member:m1', product_name: 'Platinum Cleaning Membership',
        fulfillment_type: 'cleaning_membership', fulfillment_payload: { membership_id: 'm1' },
        remaining_invoices: null,
      }],
      billing_dunning_events: [],
    });
    const created: any[] = [];
    const result = await generateDueBillingInvoices(db, {
      now: new Date('2026-12-12T12:00:00Z'),
      createInvoice: async (input: any) => { created.push(input); return { providerInvoiceId: 'qb1', paymentUrl: 'https://pay.intuit.com/1' }; },
    });
    expect(result).toMatchObject({ processed: 1, failed: 0 });
    expect(created[0].idempotencyKey).toBe('schedule:s1:2026-10-01');
    expect(created[0].fulfillment.type).toBe('cleaning_membership');
    // Oct -> Nov -> Dec -> Jan: one invoice, next date in the future.
    expect(db.tables.billing_schedules[0].next_invoice_date).toBe('2027-01-01');
  });

  it('records a generation failure once per day and skips same-day retries', async () => {
    const db = fakeDb({
      billing_schedules: [{
        id: 's1', provider: 'quickbooks', collection_mode: 'manual_invoice', status: 'active',
        next_invoice_date: '2026-12-12', cadence: 'monthly', amount_cents: 2900,
        customer_external_key: 'organization:o1', customer_name: 'A', customer_email: 'a@example.com',
        canonical_product_key: 'platform-subscription', product_name: 'Solo',
        fulfillment_type: 'platform_subscription', fulfillment_payload: { amount_cents: 2900 },
        remaining_invoices: null,
      }],
      billing_dunning_events: [],
    });
    let attempts = 0;
    const failing = async () => { attempts += 1; throw new Error('QuickBooks unavailable'); };
    const first = await generateDueBillingInvoices(db, { now: new Date('2026-12-12T12:00:00Z'), createInvoice: failing });
    const second = await generateDueBillingInvoices(db, { now: new Date('2026-12-12T13:00:00Z'), createInvoice: failing });
    expect(first.failed).toBe(1);
    expect(second.skipped).toBe(1);
    expect(attempts).toBe(1);
    expect(db.tables.billing_dunning_events[0]).toMatchObject({ stage: 'generation_failed', status: 'recorded' });
  });
});

describe('failed-renewal dunning', () => {
  it('stages by days overdue', () => {
    expect(dunningStageFor(0)).toBeNull();
    expect(dunningStageFor(1)).toBe('reminder');
    expect(dunningStageFor(3)).toBe('retry');
    expect(dunningStageFor(7)).toBe('grace');
    expect(dunningStageFor(10)).toBe('suspension');
    expect(daysOverdue('2026-12-01', new Date('2026-12-12T00:00:00Z'))).toBe(11);
  });

  it('notifies, records the ledger, suspends after grace, and never re-sends a stage', async () => {
    const db = fakeDb({
      billing_invoices: [{
        id: 'inv9', provider: 'quickbooks', billing_schedule_id: 's9', customer_email: 'a@example.com',
        total_cents: 1900, status: 'open', due_at: '2026-12-01',
        payment_url: 'https://pay.intuit.com/9', fulfillment_type: 'cleaning_membership',
      }],
      billing_schedules: [{
        id: 's9', status: 'active', product_name: 'Platinum Cleaning Membership',
        customer_email: 'a@example.com', collection_mode: 'manual_invoice', dunning_status: 'none',
      }],
      billing_dunning_events: [],
    });
    const sent: any[] = [];
    const send = async (opts: any) => { sent.push(opts); return { success: true }; };
    const first = await processFailedRenewals(db, { now: new Date('2026-12-12T12:00:00Z'), send });
    expect(first).toMatchObject({ processed: 1, notified: 1, suspended: 1 });
    expect(sent[0].text).toContain('https://pay.intuit.com/9');
    expect(db.tables.billing_schedules[0]).toMatchObject({ status: 'paused', dunning_status: 'suspended' });
    expect(db.tables.billing_invoices[0].status).toBe('past_due');
    expect(db.tables.billing_dunning_events).toHaveLength(1);
    const second = await processFailedRenewals(db, { now: new Date('2026-12-12T13:00:00Z'), send });
    expect(second.notified).toBe(0);
    expect(sent).toHaveLength(1);
  });
});

describe('PayPal honest not_configured', () => {
  it('reports and records unconfigured automatic schedules without provisioning', async () => {
    const db = fakeDb({
      billing_schedules: [
        { id: 'a1', collection_mode: 'automatic', collection_provider: 'paypal', status: 'paused', provider_status: 'not_configured', provider_subscription_id: null, customer_email: 'a@example.com' },
        { id: 'a2', collection_mode: 'automatic', collection_provider: 'paypal', status: 'active', provider_status: 'active', provider_subscription_id: 'I-123', customer_email: 'b@example.com' },
      ],
      billing_dunning_events: [],
    });
    const result = await reportPayPalNotConfigured(db, new Date('2026-12-12T12:00:00Z'));
    expect(result).toMatchObject({ automaticSchedules: 2, notConfigured: 1, status: 'not_configured', recorded: 1 });
    expect(db.tables.billing_dunning_events[0]).toMatchObject({ stage: 'paypal_not_configured', status: 'not_configured' });
    const again = await reportPayPalNotConfigured(db, new Date('2026-12-12T13:00:00Z'));
    expect(again.recorded).toBe(0);
  });
});

describe('migration contract', () => {
  it('adds dunning ledger, pause state and pause/resume RPCs; no Stripe', () => {
    const sql = readFileSync(join(process.cwd(), 'supabase/migrations/20261216010500_subscriptions_cleaning_recurring_dunning.sql'), 'utf8');
    expect(sql).toContain('create table if not exists public.billing_dunning_events');
    expect(sql).toContain('cleaning_pause_membership');
    expect(sql).toContain('cleaning_resume_membership');
    expect(sql).toContain('m.paused_at is null');
    expect(sql.toLowerCase()).not.toContain('stripe');
  });
});
