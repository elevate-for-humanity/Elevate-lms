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
  await db.exec(readFileSync('tests/fixtures/store-order-schema.sql','utf8'));
  await db.exec(`insert into products values ('${kit}','hvac-toolkit','physical','shop',false,4), ('${book}','other','digital','shop',false,null);`);
  await db.exec(readFileSync('supabase/migrations/20261206054805_complete_paid_store_order.sql', 'utf8'));
});
afterAll(async () => { await db.close(); });

beforeEach(async () => {
  await db.exec("truncate billing_invoices,store_orders,cart_items,user_entitlements; update products set inventory_quantity=4 where type='physical'");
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
  expect((await settle()).rows[0].result).toBeNull();
  expect(await first('select count(*)::int as n from user_entitlements')).toEqual({n:0});
  expect(await first('select status,provider_invoice_id from store_orders')).toEqual({status:'paid_review',provider_invoice_id:'provider-1'});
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

it('preserves allowed shipping states and accepts failed checkout recovery only for a verified USD receipt', async () => {
  await db.exec("update store_orders set status='failed'; update billing_invoices set currency='CAD'");
  await expect(settle()).rejects.toThrow('Confirmed store payment');
  expect(await first('select status from store_orders')).toEqual({status:'failed'});
  await db.exec("update billing_invoices set currency='usd'");
  await settle();
  for (const status of ['shipped', 'delivered']) {
    await db.query('update store_orders set status=$1',[status]);
    await settle();
    expect(await first('select status from store_orders')).toEqual({status});
    expect(await first('select inventory_quantity from products where inventory_quantity is not null')).toEqual({inventory_quantity:2});
  }
  await expect(db.exec("update store_orders set status='unrecognized'")).rejects.toThrow();
});

it('records a legacy payment without releasing mixed items until staff reconcile the address and available stock', async () => {
  await db.query('update store_orders set items=$1', [JSON.stringify([items[0], { ...items[1], requires_shipping: false }])]);
  await db.query('update billing_invoices set fulfillment_payload=$1', [JSON.stringify({...payload,shipping_address:null})]);
  await db.exec("update products set inventory_quantity=null where type='physical'");
  expect((await settle()).rows[0].result).toBeNull();
  expect((await settle()).rows[0].result).toBeNull();
  expect(await first('select status,provider_invoice_id,notes from store_orders')).toMatchObject({
    status: 'paid_review', provider_invoice_id: 'provider-1', notes: expect.stringContaining('Reconcile tracked stock'),
  });
  expect(await first('select count(*)::int as n from user_entitlements')).toEqual({n:0});
  expect(await first('select id from cart_items')).toEqual({id:saved});
  await db.query('update store_orders set shipping_address=$1', [JSON.stringify(address)]);
  expect((await settle()).rows[0].result).toBeNull();
  expect((await first<{notes:string}>('select notes from store_orders')).notes).not.toContain('delivery address');
  await db.exec("update products set inventory_quantity=4 where type='physical'");
  expect((await settle()).rows[0].result).toBe(order);
  expect((await settle()).rows[0].result).toBe(order);
  expect(await first("select inventory_quantity from products where type='physical'")).toEqual({inventory_quantity:2});
  expect(await first('select status,shipping_address from store_orders')).toEqual({status:'paid',shipping_address:address});
  expect(await first('select count(*)::int as n from user_entitlements')).toEqual({n:1});
});
it('keeps current checkout stock protections and a mismatched legacy snapshot closed', async () => {
  await db.exec("update products set inventory_quantity=null where type='physical'");
  await db.query('update store_orders set items=$1', [JSON.stringify([items[0], { ...items[1], cart_item_id: null, cart_item_updated_at: null }])]);
  expect((await settle()).rows[0].result).toBeNull();
  await db.query('update store_orders set items=$1', [JSON.stringify([items[0], { ...items[1], unit_price_cents: 199 }])]);
  await expect(settle()).rejects.toThrow('paid amount');
  expect(await first('select status from store_orders')).toEqual({status:'paid_review'});
});

it('keeps a corrected delivery address when a stock-held paid order is retried', async () => {
  await db.exec("update products set inventory_quantity=1 where type='physical'");
  expect((await settle()).rows[0].result).toBeNull();
  const corrected = { ...address, address: 'Confirmed replacement address' };
  await db.query('update store_orders set shipping_address=$1', [JSON.stringify(corrected)]);
  expect((await settle()).rows[0].result).toBeNull();
  expect(await first('select shipping_address from store_orders')).toEqual({shipping_address:corrected});
  await db.exec("update products set inventory_quantity=2 where type='physical'");
  expect((await settle()).rows[0].result).toBe(order);
  expect((await settle()).rows[0].result).toBe(order);
  expect(await first('select status,shipping_address from store_orders')).toEqual({status:'paid',shipping_address:corrected});
  expect(await first("select inventory_quantity from products where type='physical'")).toEqual({inventory_quantity:0});
});
