import { before, after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { PGlite } from '@electric-sql/pglite';

const load = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
const source = stripTypeScriptTypes(load('lib/store/hvac-course-product.ts'), { mode: 'transform' });
const { HVAC_STORE_BUNDLE: bundle, HVAC_STORE_COURSE_ID: course } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const db = new PGlite();
const order = '00000000-0000-4000-8000-000000000001';
const buyer = '00000000-0000-4000-8000-000000000002';
const invoice = '00000000-0000-4000-8000-000000000003';
const item = { product_id: bundle.id, slug: bundle.slug, name: bundle.name, type: 'digital_workbook', quantity: 1, unit_price_cents: bundle.price * 100 };
const settle = () => db.query('select complete_paid_store_order($1,$2)', [invoice,order]);
const enrollments = async () => (await db.query('select student_id,course_id,status,progress from course_enrollments')).rows;
before(async () => {
  await db.exec(load('tests/fixtures/store-order-schema.sql'));
  await db.exec(load('supabase/migrations/20261206054805_complete_paid_store_order.sql'));
});
after(() => db.close());
beforeEach(async () => {
  await db.exec('truncate store_orders,billing_invoices,course_enrollments,user_entitlements');
  await db.query("insert into store_orders(id,user_id,status,total_cents,items) values($1,$2,'pending',$3,$4)", [order,buyer,item.unit_price_cents,JSON.stringify([item])]);
  await db.query("insert into billing_invoices values($1,'quickbooks','test','paid',now(),$2,'store_order',$3,'USD')",
    [invoice,item.unit_price_cents,JSON.stringify({ store_order_id: order, user_id: buyer, amount_cents: item.unit_price_cents })]);
});
test('a verified purchase and its replay grant exactly one enrollment to the right buyer and course', async () => {
  await settle();
  await settle();
  assert.deepEqual(await enrollments(), [{ student_id:buyer, course_id:course, status:'active', progress:0 }]);
});
test('unpaid or mismatched receipts grant nothing', async () => {
  await db.exec("update billing_invoices set status='open'");
  await assert.rejects(settle(), /Confirmed store payment/);
  await db.exec("update billing_invoices set status='paid',fulfillment_payload=fulfillment_payload || '{\"user_id\":\"other\"}'");
  await assert.rejects(settle(), /does not match/);
  assert.deepEqual(await enrollments(), []);
});
test('quantity, price and SKU must match the advertised bundle', async () => {
  for (const patch of [{ quantity:2 }, { unit_price_cents:1 }, { slug:'other' }]) {
    await db.query('update store_orders set items=$1', [JSON.stringify([{ ...item, ...patch }])]);
    await assert.rejects(settle(), /Invalid HVAC/);
    assert.deepEqual(await enrollments(), []);
  }
});
test('completed enrollment and existing progress are preserved', async () => {
  await db.query("insert into course_enrollments(student_id,course_id,status,progress) values($1,$2,'completed',100)", [buyer,course]);
  await settle();
  assert.deepEqual(await enrollments(), [{student_id:buyer,course_id:course,status:'completed',progress:100}]);
});
test('revoked enrollment and later failure of another cart line roll back all grants', async () => {
  await db.query("insert into course_enrollments(student_id,course_id,status,revoked_at,progress) values($1,$2,'active',now(),70)", [buyer,course]);
  await assert.rejects(settle(), /requires staff review/);
  assert.equal((await enrollments())[0].progress, 70);
  await db.exec('delete from course_enrollments');
  const other = { ...item, product_id:'ffffffff-0000-4000-8000-000000000001', track_inventory:true };
  await db.query('update store_orders set items=$1', [JSON.stringify([item,other])]);
  await assert.rejects(settle(), /stock|inventory/i);
  assert.deepEqual(await enrollments(), []);
  assert.equal((await db.query('select count(*)::int as n from user_entitlements')).rows[0].n, 0);
});
