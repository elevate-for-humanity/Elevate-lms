import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

test('confirmed program payment and delivery job commit together without replaying prior payments', async () => {
  const db = new PGlite();
  try {
    const read = file => readFileSync(new URL('../../supabase/migrations/' + file, import.meta.url), 'utf8');
    await db.exec('create role anon; create role authenticated; create role service_role;');
    await db.exec(read('20260911090000_provider_neutral_billing.sql').split('-- Add provider-neutral')[0]);
    const seed = `insert into billing_invoices
      (provider,provider_invoice_id,idempotency_key,customer_external_key,customer_email,total_cents,fulfillment_type,status,paid_at)
      values ('quickbooks',$1,$1,'user:abc','fixture@example.invalid',60000,$2,$3, case when $3='paid' then now() end)`;
    await db.query(seed,['old','program_enrollment','paid']);
    await db.exec(read('20261213113053_atomic_paid_program_outbox.sql'));
    await db.query(seed,['new','program_enrollment','open']);
    await db.query(seed,['manual',null,'paid']);
    await db.exec("update billing_invoices set status='paid', paid_at=now() where idempotency_key='old'");
    const jobs = async () => (await db.query('select i.idempotency_key,j.status,j.attempts from billing_fulfillment_jobs j join billing_invoices i on i.id=j.billing_invoice_id')).rows;
    assert.deepEqual(await jobs(), []);
    const pay = "update billing_invoices set status='paid', paid_at=now() where idempotency_key='new'";
    await db.exec('alter table billing_fulfillment_jobs add constraint simulate_failure check(false)');
    await assert.rejects(db.exec(pay), /simulate_failure/);
    assert.equal((await db.query("select status from billing_invoices where idempotency_key='new'")).rows[0].status,'open');
    await db.exec('alter table billing_fulfillment_jobs drop constraint simulate_failure');
    await db.exec(pay);
    assert.deepEqual(await jobs(), [{ idempotency_key: 'new', status: 'pending', attempts: 0 }]);
    await db.exec("update billing_fulfillment_jobs set status='completed', attempts=2");
    await db.exec(pay);
    assert.deepEqual(await jobs(), [{ idempotency_key: 'new', status: 'completed', attempts: 2 }]);
    await db.query(seed,['immediate','program_enrollment','paid']);
    assert.equal((await jobs()).length,2);
  } finally { await db.close(); }
});
