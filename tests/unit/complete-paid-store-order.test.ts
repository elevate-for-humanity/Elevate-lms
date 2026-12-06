// @vitest-environment node
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

const db = new PGlite();
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const buyer = id(1), order = id(2), invoice = id(3), book = id(4), kit = id(5), saved = id(6);
const cartRevision = '2026-01-01T12:00:00Z';
const address = { address: 'Test address', city: 'Test city', state: 'IN', zip_code: '46201' };
const items = [
  { product_id: book, name: 'Digital guide', type: 'digital', quantity: 1, unit_price_cents: 100,
    track_inventory: false, requires_shipping: false, cart_item_id: saved, cart_item_updated_at: cartRevision },
  { product_id: kit, name: 'Physical kit', type: 'physical', quantity: 2, unit_price_cents: 200,
    track_inventory: true, requires_shipping: true },
];
const payload = { user_id: buyer, store_order_id: order, amount_cents: 500, shipping_address: address };
const settle = () => db.query<{ result: string }>('select public.complete_paid_store_order($1,$2) as result', [invoice, order]);
const first = async <T = Record<string, unknown>>(sql: string) => (await db.query<T>(sql)).rows[0];

beforeAll(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table billing_invoices(id uuid primary key, provider text, provider_invoice_id text, status text, paid_at timestamptz,
      total_cents bigint, fulfillment_type text, fulfillment_payload jsonb);
    create table store_orders(id uuid primary key, user_id uuid, status text, total_cents integer, items jsonb,
      billing_provider text, provider_invoice_id text, shipping_address jsonb, notes text, updated_at timestamptz);
    create table cart_items(id uuid primary key, user_id uuid, product_id uuid, quantity integer, updated_at timestamptz);
    create table products(id uuid primary key, slug text, type text, category text, requires_shipping boolean, inventory_quantity integer);
    create table user_entitlements(id uuid primary key default gen_random_uuid(),user_id uuid,product_id uuid,name text,description text,status text,
      entitlement_type text,granted_at timestamptz,billing_provider text,provider_payment_id text,updated_at timestamptz,revoked_at timestamptz);
    create unique index entitlements_user_product on user_entitlements(user_id,product_id) where product_id is not null;
    insert into products values ('${kit}','hvac-toolkit','physical','shop',false,4), ('${book}','other','digital','shop',false,null);
    grant select,insert,update,delete on all tables in schema public to service_role;`);
  await db.exec(readFileSync('supabase/migrations/20261206054805_complete_paid_store_order.sql', 'utf8'));
});
afterAll(async () => { await db.close(); });

beforeEach(async () => {
  await db.exec('truncate billing_invoices,store_orders,cart_items,user_entitlements; update products set inventory_quantity=4 where inventory_quantity is not null');
  await db.query('insert into store_orders(id,user_id,status,total_cents,items) values ($1,$2,\'pending\',500,$3)', [order,buyer,JSON.stringify(items)]);
  await db.query(`insert into billing_invoices values ($1,'quickbooks','provider-1','paid',now(),500,'store_order',$2)`, [invoice,JSON.stringify(payload)]);
  await db.query('insert into cart_items values($1,$2,$3,1,$4)', [saved,buyer,book,cartRevision]);
});

it('limits settlement to the service role and corrects only physical seed rows', async () => {
  expect(await first(`select
    has_function_privilege('anon','public.complete_paid_store_order(uuid,uuid)','execute') as anon,
    has_function_privilege('authenticated','public.complete_paid_store_order(uuid,uuid)','execute') as member,
    has_function_privilege('service_role','public.complete_paid_store_order(uuid,uuid)','execute') as worker`))
    .toEqual({anon:false,member:false,worker:true});
  expect((await db.query('select slug,requires_shipping from products order by slug')).rows)
    .toEqual([{slug:'hvac-toolkit',requires_shipping:true},{slug:'other',requires_shipping:false}]);
  await db.exec('set role service_role');
  try { expect((await settle()).rows[0].result).toBe(order); } finally { await db.exec('reset role'); }
});

it('settles only once on duplicate delivery, ships physical items, and grants digital access', async () => {
  await db.query('insert into cart_items values($1,$2,$3,2,$4)', [id(12),buyer,kit,cartRevision]);
  await Promise.all([settle(),settle()]);
  expect(await first('select status,billing_provider,provider_invoice_id,shipping_address from store_orders'))
    .toEqual({status:'paid',billing_provider:'quickbooks',provider_invoice_id:'provider-1',shipping_address:address});
  expect(await first('select inventory_quantity from products where type=\'physical\'')).toEqual({inventory_quantity:2});
  expect((await db.query('select user_id,product_id,provider_payment_id from user_entitlements')).rows)
    .toEqual([{user_id:buyer,product_id:book,provider_payment_id:invoice}]);
  expect((await db.query('select id from cart_items')).rows).toEqual([{id:id(12)}]);
});

it('retains a saved-cart revision changed while checkout was open', async () => {
  await db.exec("update cart_items set updated_at=now()");
  await settle();
  expect((await db.query('select id from cart_items')).rows).toEqual([{id:saved}]);
});

it('rolls back earlier digital grants and cart removals on an inventory shortage, then retries', async () => {
  await db.exec("update products set inventory_quantity=1 where type='physical'");
  await expect(settle()).rejects.toThrow('Insufficient inventory');
  expect(await first('select count(*)::int as n from user_entitlements')).toEqual({n:0});
  expect(await first('select status from store_orders')).toEqual({status:'pending'});
  expect(await first('select id from cart_items')).toEqual({id:saved});
  expect(await first("select inventory_quantity from products where type='physical'")).toEqual({inventory_quantity:1});
  await db.exec("update products set inventory_quantity=2 where type='physical'");
  await settle();
  expect(await first("select inventory_quantity from products where type='physical'")).toEqual({inventory_quantity:0});
});

it('reconciles a timed-out checkout only when its exact invoice is verified paid', async () => {
  await db.exec("update store_orders set status='failed';update billing_invoices set status='open',paid_at=null");
  await expect(settle()).rejects.toThrow('Confirmed store payment');
  await db.exec("update billing_invoices set status='paid',paid_at=now()");
  await db.query('update billing_invoices set fulfillment_payload=$1', [JSON.stringify({...payload,user_id:id(9)})]);
  await expect(settle()).rejects.toThrow('Payment does not match');
  await db.query('update billing_invoices set fulfillment_payload=$1', [JSON.stringify(payload)]);
  await settle();
  await db.exec("update billing_invoices set provider_invoice_id='different'");
  await expect(settle()).rejects.toThrow('Payment does not match');
});

it('rejects a mismatched line total, missing shipping or a revoked entitlement without recording fulfillment', async () => {
  await db.query('update store_orders set items=$1', [JSON.stringify([{...items[0],unit_price_cents:99},items[1]])]);
  await expect(settle()).rejects.toThrow('paid amount');
  await db.query('update store_orders set items=$1', [JSON.stringify(items)]);
  await db.query('update billing_invoices set fulfillment_payload=$1', [JSON.stringify({...payload,shipping_address:null})]);
  await expect(settle()).rejects.toThrow('Shipping address');
  await db.query('update billing_invoices set fulfillment_payload=$1', [JSON.stringify(payload)]);
  await db.query("insert into user_entitlements(user_id,product_id,revoked_at) values($1,$2,now())",[buyer,book]);
  await expect(settle()).rejects.toThrow('Revoked');
  expect(await first('select status from store_orders')).toEqual({status:'pending'});
});
