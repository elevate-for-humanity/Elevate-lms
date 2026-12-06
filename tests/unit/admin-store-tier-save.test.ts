// @vitest-environment node
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';

const db = new PGlite();
const id = '11111111-1111-4111-8111-111111111111';
const sql = 'select public.save_admin_store_product($1,$2,$3,$4,$5,$6) as result';
const save = (name: string, status: string, tiers: unknown) =>
  db.query<{result: {prices: Array<{tier: string; id: string}>}}>(sql,
    [id, name, 'description', status, ['feature'], tiers === null ? null : JSON.stringify(tiers)]);
const tier = { name: 'Standard', amount_cents: 1200, features: ['one seat'] };

beforeAll(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table store_products (id uuid primary key, name text, description text, status text, updated_at timestamptz);
    create table store_prices (id uuid primary key default gen_random_uuid(), product_id uuid references store_products,
      interval text, amount_cents int not null check(amount_cents >= 0), currency text, active boolean);
  `);
  await db.exec(readFileSync('supabase/migrations/20261206054849_save_admin_store_product_tiers.sql','utf8'));
});
afterAll(() => db.close());

it('stores new tier IDs once, preserves a provider price and rolls back a failed edit', async () => {
  const first = await save('Kit', 'active', { standard: tier });
  const priceId = first.rows[0].result.prices[0].id;
  await db.query('insert into store_prices(product_id, amount_cents, active) values($1, 500, true)', [id]);
  const second = await save('Kit', 'active', { standard: {...tier, amount_cents: 1500} });
  expect(second.rows[0].result.prices[0].id).toBe(priceId);
  await expect(save('Invalid edit', 'draft', { a: tier, z: { ...tier, amount_cents: -1 } })).rejects.toThrow();
  expect((await db.query('select name, status, features from store_products')).rows)
    .toEqual([{name:'Kit',status:'active',features:['feature']}]);
  expect((await db.query('select amount_cents from store_prices order by amount_cents')).rows)
    .toEqual([{amount_cents:500},{amount_cents:1500}]);
  await save('Kit', 'active', {});
  expect((await db.query('select amount_cents, active from store_prices order by amount_cents')).rows)
    .toEqual([{amount_cents:500,active:true},{amount_cents:1500,active:false}]);
});
it('restricts the atomic editor to the server billing role', async () => {
  const grants = await db.query("select rolname, has_function_privilege(rolname,'public.save_admin_store_product(uuid,text,text,text,text[],jsonb)','execute') as can_save from pg_roles where rolname in ('anon','authenticated','service_role') order by rolname");
  expect(grants.rows).toEqual([{rolname:'anon',can_save:false},{rolname:'authenticated',can_save:false},{rolname:'service_role',can_save:true}]);
});
