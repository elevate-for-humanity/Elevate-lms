import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const migration = name => readFileSync(new URL('../../supabase/migrations/' + name, import.meta.url), 'utf8');
const one = async (sql, values = []) => (await db.query(sql, values)).rows[0];
const settle = id => db.query('select settle_paid_implementation_order($1)', [id]);
before(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users(id uuid primary key);`);
  await db.exec(migration('20260829115259_implementation_order_fulfillment.sql'));
  await db.exec(migration('20260911090000_provider_neutral_billing.sql').split('create table if not exists public.billing_fulfillment_jobs')[0]);
  await db.exec(`alter table implementation_orders add billing_provider text, add provider_invoice_id text;
    alter table billing_invoices add billing_schedule_id uuid references billing_schedules(id);
    alter table billing_schedules add collection_mode text default 'automatic', add collection_provider text default 'paypal';`);
  await db.exec(migration('20261206054804_settle_paid_implementation_order.sql'));
});
after(() => db.close());

async function order(choice = 'deposit') {
  const email = 'buyer@example.test';
  const deposit = choice === 'deposit';
  return one(`insert into implementation_orders(package_id,package_name,payment_choice,package_total_cents,
    checkout_amount_cents,balance_due_cents,installment_count,installment_amount_cents,customer_email,customer_name)
    values('launch','Launch',$1,300000,$2,300000,$3,$4,$5,'Example') returning *`,
    [choice, deposit ? 75000 : 300000, deposit ? 6 : 0, deposit ? 37500 : 0, email]);
}
async function invoice(o, schedule, due = '2027-02-28', status = 'paid') {
  const cents = schedule ? 37500 : o.checkout_amount_cents;
  const key = schedule ? 'schedule:' + schedule + ':' + due : 'implementation:' + o.id + ':' + o.payment_choice;
  return one(`insert into billing_invoices(provider,provider_invoice_id,idempotency_key,customer_external_key,customer_email,
    total_cents,status,paid_at,due_at,fulfillment_type,fulfillment_payload,billing_schedule_id)
    values('quickbooks',gen_random_uuid()::text,$1,'implementation:' || $2,$2,$3,$4,'2027-01-31T20:00Z',$5,$6,$7,$8) returning id`,
    [key, o.customer_email, cents, status, due, schedule ? 'implementation_installment' : 'implementation_package',
     JSON.stringify({ implementation_order_id: o.id, amount_cents: cents, package_total_cents: 300000, payment_choice: o.payment_choice }), schedule]);
}
test('payment is required before scheduling or delivery and individual receipts settle once', async () => {
  const purchase = await order();
  const initial = await invoice(purchase, null, undefined, 'open');
  await assert.rejects(settle(initial.id), /Verified paid/);
  const count = () => one('select count(*)::int as n from billing_schedules where canonical_product_key=$1', ['implementation-balance-' + purchase.id]);
  assert.equal((await count()).n, 0);
  await db.query("update billing_invoices set status='paid' where id=$1", [initial.id]);
  await settle(initial.id);
  await db.query("update billing_invoices set paid_at=paid_at + interval '1 day' where id=$1", [initial.id]);
  await settle(initial.id);
  assert.equal((await one("select (paid_at at time zone 'UTC')::date::text as day from implementation_payment_receipts where billing_invoice_id=$1",[initial.id])).day, '2027-01-31');
  const schedule = await one(`select id,collection_mode,collection_provider,remaining_invoices,next_invoice_date::text from billing_schedules
    where canonical_product_key=$1`, ['implementation-balance-' + purchase.id]);
  assert.deepEqual({ ...schedule, id: undefined }, { id: undefined, collection_mode: 'manual_invoice', collection_provider: 'none', remaining_invoices: 6, next_invoice_date: '2027-02-28' });
  const readBalance = () => one('select status,amount_paid_cents,balance_due_cents,installments_paid from implementation_orders where id=$1', [purchase.id]);
  const check = async (paid, installments, status) => assert.deepEqual(await readBalance(), {
    amount_paid_cents: paid, balance_due_cents: 300000 - paid, installments_paid: installments, status,
  });
  await check(75000, 0, 'deposit_paid');
  for (let index = 0; index < 6; index++) {
    const date = '2027-0' + (index + 2) + '-28';
    const payment = await invoice(purchase, schedule.id, date);
    await settle(payment.id);
    await settle(payment.id);
    await check(75000 + (index + 1) * 37500, index + 1, index === 5 ? 'paid_in_full' : 'deposit_paid');
  }
  await assert.rejects(settle((await invoice(purchase, schedule.id, '2027-08-28')).id), /exceeds/);
  assert.equal((await count()).n, 1);
});
test('full payment completes without an installment schedule and the procedure is service-only', async () => {
  const purchase = await order('full');
  const payment = await invoice(purchase, null);
  await settle(payment.id);
  await settle(payment.id);
  assert.deepEqual(await one('select status,balance_due_cents from implementation_orders where id=$1', [purchase.id]), { status: 'paid_in_full', balance_due_cents: 0 });
  assert.equal((await one('select count(*)::int as n from billing_schedules where canonical_product_key=$1', ['implementation-balance-' + purchase.id])).n, 0);
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const permission = await one("select has_function_privilege($1, 'settle_paid_implementation_order(uuid)', 'execute') as permitted", [role]);
    assert.equal(permission.permitted, role === 'service_role');
  }
});
