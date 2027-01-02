// @vitest-environment node
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';

/**
 * Invicta commerce — database contract (Dec 23, 2026).
 *
 * Runs the real migrations against a minimal fixture schema and proves:
 *  - the Invicta plan catalog carries Elizabeth's tiers ($20/$60/$120)
 *    in the DB-backed subscription foundation, with her credit allowances;
 *  - the store products mirror those prices and carry the credit packs;
 *  - EVERY credit movement writes a ledger row — purchases through
 *    grant_app_credits (idempotent by key) and trial grants through
 *    ensure_app_trial_wallet (the pre-fix version wrote none);
 *  - a verified paid Invicta invoice activates the subscription through
 *    the proven per-app delivery RPC, validated against the catalog.
 */

const db = new PGlite();
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const buyer = id(1);
const invoiceOk = id(10);
const invoiceBadPlan = id(11);
const invoiceLegacy = id(12);

const first = async <T = Record<string, unknown>>(sql: string, params?: unknown[]) =>
  (await db.query<T>(sql, params as never[])).rows[0];

beforeAll(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
    create function auth.role() returns text language sql as $$ select 'service_role'::text $$;
    create table public.tenants (id uuid primary key);
    create table public.profiles (id uuid primary key, tenant_id uuid);
    create table public.products (
      id uuid primary key default gen_random_uuid(),
      slug varchar not null unique,
      name varchar not null,
      description text,
      short_description text,
      price numeric not null default 0,
      price_cents integer,
      type varchar default 'digital',
      category varchar,
      billing_type text default 'one_time',
      recurring_interval text,
      currency text default 'usd',
      is_active boolean default true,
      track_inventory boolean default false,
      requires_shipping boolean default false,
      requires_approval boolean default false,
      sort_order integer default 0
    );
    create table public.user_app_subscriptions (
      id uuid primary key default gen_random_uuid(),
      user_id uuid,
      app_slug text,
      plan text default 'starter',
      status text default 'inactive',
      trial_ends_at timestamptz,
      current_period_start timestamptz,
      current_period_end timestamptz,
      billing_provider text,
      provider_subscription_id text,
      stripe_subscription_id text,
      created_at timestamptz default now(),
      updated_at timestamptz default now()
    );
    create unique index user_app_subscriptions_user_app_unique
      on public.user_app_subscriptions (user_id, app_slug);
    create table public.billing_invoices (
      id uuid primary key,
      status text,
      provider text,
      fulfillment_type text,
      fulfillment_payload jsonb,
      total_cents integer,
      paid_at timestamptz
    );
    create table public.individual_app_deliveries (
      invoice_id uuid primary key,
      user_id uuid,
      app_slug text,
      receipt jsonb
    );
    create table public.agreement_versions (
      agreement_type text not null,
      version text not null,
      current_version text not null,
      document_url text not null,
      unique (agreement_type, version)
    );
    insert into auth.users values ('${buyer}');
  `);
  await db.exec(readFileSync('supabase/migrations/20260702000017_saas_subscription_foundation.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20260810213000_website_builder_trial_credits.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20261223210000_invicta_commerce.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20261228160000_invicta_work_credit_packs.sql', 'utf8'));
});

afterAll(async () => {
  await db.close();
});

it('seeds her Invicta tiers in the DB plan catalog — and only there', async () => {
  const rows = (await db.query<{ slug: string; monthly: string; credits: number }>(
    `select slug, monthly_price::text as monthly, (limits->>'credits_monthly')::int as credits
       from public.subscription_plans
      where limits->>'app_slug' = 'invicta'
      order by sort_order`,
  )).rows;
  expect(rows).toEqual([
    { slug: 'invicta-personal', monthly: '20.00', credits: 60 },
    { slug: 'invicta-pro', monthly: '60.00', credits: 250 },
    { slug: 'invicta-business', monthly: '120.00', credits: 700 },
  ]);
  // Every Invicta plan carries at least the studio + agent-team features.
  const featureCount = await first<{ n: number }>(
    `select count(*)::int as n from public.plan_features pf
       join public.subscription_plans p on p.id = pf.plan_id
      where p.slug like 'invicta-%'`,
  );
  expect(featureCount.n).toBeGreaterThanOrEqual(7);
});

it('seeds the cart products: plans at her prices and purchasable credit packs', async () => {
  const rows = (await db.query<{ slug: string; cents: number; kind: string; credits: number | null }>(
    `select slug, price_cents as cents, metadata->>'kind' as kind,
            (metadata->>'credits')::int as credits
       from public.products
      where metadata->>'app_slug' = 'invicta'
      order by sort_order`,
  )).rows;
  expect(rows).toEqual([
    { slug: 'invicta-personal', cents: 2000, kind: 'subscription', credits: null },
    { slug: 'invicta-pro', cents: 6000, kind: 'subscription', credits: null },
    { slug: 'invicta-business', cents: 12000, kind: 'subscription', credits: null },
    { slug: 'invicta-credits-25', cents: 2500, kind: 'credit_pack', credits: 25 },
    { slug: 'invicta-credits-100', cents: 10000, kind: 'credit_pack', credits: 100 },
    { slug: 'invicta-credits-250', cents: 25000, kind: 'credit_pack', credits: 250 },
    { slug: 'invicta-work-credits-25', cents: 5000, kind: 'credit_pack', credits: 25 },
    { slug: 'invicta-work-credits-100', cents: 20000, kind: 'credit_pack', credits: 100 },
    { slug: 'invicta-work-credits-250', cents: 50000, kind: 'credit_pack', credits: 250 },
  ]);
});

it('seeds the work-credit packs at her premium prices, with the autopay deal on the row (Dec 28, 2026)', async () => {
  const rows = (await db.query<{ slug: string; cents: number; purse: string; autopay: number }>(
    `select slug, price_cents as cents, metadata->>'purse' as purse,
            (metadata->>'autopay_price_cents')::int as autopay
       from public.products
      where category = 'invicta-work-credits'
      order by sort_order`,
  )).rows;
  // $2 per work credit standard; exactly half with automatic drafts.
  expect(rows).toEqual([
    { slug: 'invicta-work-credits-25', cents: 5000, purse: 'work', autopay: 2500 },
    { slug: 'invicta-work-credits-100', cents: 20000, purse: 'work', autopay: 10000 },
    { slug: 'invicta-work-credits-250', cents: 50000, purse: 'work', autopay: 25000 },
  ]);
  // The regular packs keep their $1 face value — the premium shelf
  // never repriced them.
  const regular = (await db.query<{ slug: string; cents: number }>(
    `select slug, price_cents as cents from public.products
      where category = 'invicta-credits' order by sort_order`,
  )).rows;
  expect(regular).toEqual([
    { slug: 'invicta-credits-25', cents: 2500 },
    { slug: 'invicta-credits-100', cents: 10000 },
    { slug: 'invicta-credits-250', cents: 25000 },
  ]);
});

it('registers the Invicta User Agreement version for clickwrap recording', async () => {
  const row = await first(
    `select document_url from public.agreement_versions
      where agreement_type = 'invicta_user_agreement' and version = '1.0'`,
  );
  expect(row).toEqual({ document_url: '/legal/invicta-user-agreement' });
});

it('writes a ledger row for the trial grant — balance never exists without one', async () => {
  const balance = await first<{ ensure_app_trial_wallet: number }>(
    `select public.ensure_app_trial_wallet($1, 'invicta', 25)`, [buyer]);
  expect(balance.ensure_app_trial_wallet).toBe(25);
  const ledger = (await db.query(
    `select operation, credits_delta, balance_after, source from public.user_app_credit_ledger
      where user_id = $1 and app_slug = 'invicta'`, [buyer])).rows;
  expect(ledger).toEqual([
    { operation: 'trial_grant', credits_delta: 25, balance_after: 25, source: 'trial' },
  ]);
  // A second ensure is a no-op: no second grant, no second row.
  await db.query(`select public.ensure_app_trial_wallet($1, 'invicta', 25)`, [buyer]);
  const count = await first<{ n: number }>(
    `select count(*)::int as n from public.user_app_credit_ledger where user_id = $1`, [buyer]);
  expect(count.n).toBe(1);
});

it('grants purchased credits through the ledger, idempotent by fulfillment key', async () => {
  const first1 = await first<{ grant_app_credits: number }>(
    `select public.grant_app_credits($1, 'invicta', 100, 'credit_pack_purchase', 'purchase',
       '{"order_id": "order-1"}'::jsonb, 'invicta-order:order-1:pack')`, [buyer]);
  expect(first1.grant_app_credits).toBe(125);
  const replay = await first<{ grant_app_credits: number }>(
    `select public.grant_app_credits($1, 'invicta', 100, 'credit_pack_purchase', 'purchase',
       '{"order_id": "order-1"}'::jsonb, 'invicta-order:order-1:pack')`, [buyer]);
  expect(replay.grant_app_credits).toBe(125);
  const rows = (await db.query(
    `select operation, credits_delta, balance_after from public.user_app_credit_ledger
      where user_id = $1 and operation = 'credit_pack_purchase'`, [buyer])).rows;
  expect(rows).toEqual([{ operation: 'credit_pack_purchase', credits_delta: 100, balance_after: 125 }]);
  const wallet = await first(
    `select balance, lifetime_granted from public.user_app_credit_wallets
      where user_id = $1 and app_slug = 'invicta'`, [buyer]);
  expect(wallet).toEqual({ balance: 125, lifetime_granted: 125 });
});

it('activates an Invicta subscription from a verified paid invoice, catalog-validated', async () => {
  await db.query(
    `insert into public.billing_invoices values ($1, 'paid', 'paypal', 'individual_app_subscription',
       $2::jsonb, 6000, '2026-12-23T12:00:00Z')`,
    [invoiceOk, JSON.stringify({ user_id: buyer, app_slug: 'invicta', plan_id: 'invicta-pro', amount_cents: 6000 })],
  );
  await db.query(`select public.apply_paid_individual_app_subscription($1)`, [invoiceOk]);
  const sub = await first(
    `select plan, status, current_period_start, current_period_end from public.user_app_subscriptions
      where user_id = $1 and app_slug = 'invicta'`, [buyer]);
  expect(sub.plan).toBe('invicta-pro');
  expect(sub.status).toBe('active');
  expect(new Date(sub.current_period_end as string).getTime()).toBeGreaterThan(
    new Date(sub.current_period_start as string).getTime(),
  );
  // Replay is a no-op, not a second delivery.
  await db.query(`select public.apply_paid_individual_app_subscription($1)`, [invoiceOk]);
  const deliveries = await first<{ n: number }>(
    `select count(*)::int as n from public.individual_app_deliveries where user_id = $1`, [buyer]);
  expect(deliveries.n).toBe(1);
});

it('rejects an Invicta invoice whose plan is not in the catalog', async () => {
  await db.query(
    `insert into public.billing_invoices values ($1, 'paid', 'paypal', 'individual_app_subscription',
       $2::jsonb, 6000, '2026-12-23T12:00:00Z')`,
    [invoiceBadPlan, JSON.stringify({ user_id: buyer, app_slug: 'invicta', plan_id: 'invicta-ultra', amount_cents: 6000 })],
  );
  await expect(
    db.query(`select public.apply_paid_individual_app_subscription($1)`, [invoiceBadPlan]),
  ).rejects.toThrow('Invalid paid app receipt');
});

it('keeps the legacy per-app delivery working unchanged', async () => {
  await db.query(
    `insert into public.billing_invoices values ($1, 'paid', 'quickbooks', 'individual_app_subscription',
       $2::jsonb, 2900, '2026-12-23T12:00:00Z')`,
    [invoiceLegacy, JSON.stringify({ user_id: buyer, app_slug: 'website-builder', plan_id: 'starter', amount_cents: 2900 })],
  );
  await db.query(`select public.apply_paid_individual_app_subscription($1)`, [invoiceLegacy]);
  const sub = await first(
    `select plan, status from public.user_app_subscriptions
      where user_id = $1 and app_slug = 'website-builder'`, [buyer]);
  expect(sub).toEqual({ plan: 'starter', status: 'active' });
});
