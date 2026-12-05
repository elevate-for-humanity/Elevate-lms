import assert from 'node:assert/strict';
import test from 'node:test';
import {
  apprenticeInvoiceAmount,
  expiredTuitionSchedule,
  recurringCycleCount,
} from '../../lib/billing/tuition-final-installment.ts';

const installment = {
  fulfillment_type: 'tuition_payment',
  amount_cents: 8423,
  remaining_invoices: 51,
  fulfillment_payload: { final_installment_cents: 8427 },
};

test('one issued invoice, fifty fixed PayPal payments, and one manual final invoice settle the exact tuition', () => {
  const issuedInvoice = 8423;
  const cycles = recurringCycleCount(installment);
  const finalInvoice = apprenticeInvoiceAmount({ ...installment, remaining_invoices: 1 });
  assert.equal(cycles, 50);
  assert.equal(finalInvoice, 8427);
  assert.equal(60000 + issuedInvoice + cycles * installment.amount_cents + finalInvoice, 498000);
  assert.equal(apprenticeInvoiceAmount(installment), 8423);
});

test('only an intentionally open-ended uniform subscription may use PayPal zero cycles', () => {
  const regular = { amount_cents: 8000, remaining_invoices: null };
  assert.equal(recurringCycleCount(regular), 0);
  for (const n of [-1, 0, 1.5]) assert.throws(() => recurringCycleCount({ ...regular, remaining_invoices: n }));
  assert.throws(() => recurringCycleCount({ ...installment, remaining_invoices: null }));
  assert.throws(() => recurringCycleCount({ ...installment, remaining_invoices: 1 }));
  assert.equal(recurringCycleCount({ ...regular, remaining_invoices: 1 }), 1);
});

test('uniform schedules retain all installments and a smaller variable final is also manual', () => {
  assert.equal(recurringCycleCount({ ...installment, fulfillment_payload: { final_installment_cents: 8423 } }), 51);
  assert.equal(apprenticeInvoiceAmount({
    ...installment, remaining_invoices: 1, fulfillment_payload: { final_installment_cents: 8401 },
  }), 8401);
  for (const value of [0, -5, '8427', 8427.5]) {
    assert.throws(() => recurringCycleCount({ ...installment, fulfillment_payload: { final_installment_cents: value } }));
  }
});

test('expiry waits for missing regular receipts and hands exactly one future due date to manual invoicing', () => {
  assert.deepEqual(expiredTuitionSchedule(installment, 2), { status: 'paused' });
  assert.deepEqual(expiredTuitionSchedule(installment, 1), { status: 'active', collection_mode: 'manual_invoice' });
  assert.deepEqual(expiredTuitionSchedule(installment, 0), { status: 'completed' });
  assert.deepEqual(expiredTuitionSchedule({ ...installment, status: 'canceled' }, 1), { status: 'canceled' });
  assert.deepEqual(expiredTuitionSchedule({ ...installment, status: 'completed' }, 1), { status: 'completed' });
  assert.equal(expiredTuitionSchedule({ ...installment, fulfillment_payload: {} }, 1), null);
});
