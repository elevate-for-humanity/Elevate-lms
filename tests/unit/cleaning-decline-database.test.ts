// @vitest-environment node
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

it('runs the cleaning payment and assignment ledger with isolated provider declines', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create table auth.users (id uuid primary key default gen_random_uuid());
      create table user_websites(id uuid primary key, user_id uuid);
      with owner as (insert into auth.users default values returning id)
        insert into user_websites select 'e0fcb1f1-33f8-4b2c-abeb-ec8e0a819231', id from owner;
      create table tenant_site_leads(id uuid primary key default gen_random_uuid(),website_id uuid,
        user_id uuid,name text,email text,message text,source_path text,status text);
      create table billing_invoices(id uuid primary key default gen_random_uuid(), provider text,
        idempotency_key text unique,customer_external_key text,customer_email text,total_cents integer,
        status text,paid_at timestamptz,currency text default 'usd',fulfillment_type text,fulfillment_payload jsonb);
      create table billing_schedules(customer_external_key text,customer_name text,customer_email text,
        canonical_product_key text,product_name text,product_description text,provider text,amount_cents integer,
        cadence text,next_invoice_date date,status text,collection_mode text,collection_provider text,
        fulfillment_type text,fulfillment_payload jsonb,updated_at timestamptz,
        unique(provider,customer_external_key,canonical_product_key));
    `);
    for (const file of [
      'supabase/migrations/20261123072641_cleaning_membership_jobs_ledger.sql',
      'supabase/migrations/20261214162830_cleaning_offer_decline.sql',
      'tests/integration/cleaning-ledger.sql',
    ]) await db.exec(readFileSync(file, 'utf8'));
    const result = await db.query('select count(*)::int as n from cleaning_offers where declined_at is not null');
    expect(result.rows).toEqual([{ n: 2 }]);
  } finally {
    await db.close();
  }
});
