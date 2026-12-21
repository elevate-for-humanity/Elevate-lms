import { beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ writes: [] as any[], welcome: vi.fn() }));
vi.mock('@/lib/platform/fulfillment', () => ({ fulfillPlatformSaasSubscription: vi.fn() }));
vi.mock('@/lib/enrollment/apprenticeship-welcome', () => ({ queuePaidProgramWelcome: state.welcome, queueApprenticeshipWelcome: state.welcome }));
vi.mock('@/lib/email/sendgrid', () => ({ sendEmail: vi.fn() }));
vi.mock('@/lib/billing/notify-student-payment', () => ({ notifyAdminOfStudentPayment: vi.fn() }));
vi.mock('@/lib/billing/school-invoice-order', () => ({ recordSchoolInvoiceOrder: async () => null, schoolInvoiceSnapshot: () => null }));
import { fulfillPaidBillingInvoice } from '@/lib/billing/fulfillment';
import { resolveLearnerBillingRequirement } from '@/lib/billing/learner-billing-requirement';
// Model the persisted enrollment and the read-back used by the real access
// grant, rather than stubbing out the payment/approval predicate.
let enrollment: Record<string, unknown>;
const reads: Array<{ table: string; columns: string }> = [];
const db = { from: (table: string) => {
  let values: Record<string, unknown> | undefined;
  const filters: Array<[string, unknown]> = [];
  const matches = () => filters.every(([key, value]) => Array.isArray(value) ? value.includes(enrollment[key]) : (enrollment[key] ?? null) === value);
  const q: any = {
    update: (value: Record<string, unknown>) => { values = value; return q; },
    select: (columns: string) => { reads.push({ table, columns }); return q; },
    eq: (key: string, value: unknown) => { filters.push([key, value]); return q; },
    is: (key: string, value: unknown) => q.eq(key, value),
    in: (key: string, value: unknown[]) => q.eq(key, value),
    maybeSingle: async () => {
      if (!matches()) return { data: null, error: null };
      if (values) {
        state.writes.push({ table, value: values });
        enrollment = { ...enrollment, ...values };
      }
      return { data: { ...enrollment }, error: null };
    },
    then: (resolve: any) => {
      if (values && matches()) {
        state.writes.push({ table, value: values });
        enrollment = { ...enrollment, ...values };
      }
      return Promise.resolve({ error: null }).then(resolve);
    },
  };
  return q;
} };
beforeEach(() => {
  state.writes = [];
  reads.length = 0;
  state.welcome.mockReset();
  enrollment = { id: 'e', student_id: 'u', program_id: 'program', status: 'pending', payment_status: 'pending', funding_source: 'self_pay' };
});
it('confirmed deposit fully enrolls the student; the full application stays a follow-up, not a blocker', async () => {
  await fulfillPaidBillingInvoice(db, { billing_invoice_id: 'invoice', fulfillment_type: 'program_enrollment',
    payload: { enrollment_id: 'e', student_id: 'u', amount_cents: 60000, full_application_required: true } });
  expect(state.writes[0].value).toMatchObject({
    status: 'active', payment_status: 'paid', enrollment_state: 'active',
    next_required_action: 'FULL_APPLICATION',
  });
  expect(reads).toEqual(Array(3).fill({ table: 'program_enrollments', columns: expect.stringContaining('payment_reference') }));
  expect(state.writes).toHaveLength(2);
  expect(state.writes[1].value).toMatchObject({ access_status: 'active', access_granted_at: expect.any(String), self_pay_application_verified_at: expect.any(String) });
  expect(enrollment.payment_reference).toBe('invoice');
  expect(state.welcome).toHaveBeenCalledWith(db, 'e');
});
it('preserves the existing legacy paid enrollment fulfillment contract', async () => {
  await fulfillPaidBillingInvoice(db, { billing_invoice_id: 'invoice', fulfillment_type: 'program_enrollment',
    payload: { enrollment_id: 'e', student_id: 'u', amount_cents: 60000 } });
  expect(state.writes[0].value).toMatchObject({ status: 'active', payment_status: 'paid' });
  expect(reads).toEqual(Array(3).fill({ table: 'program_enrollments', columns: expect.stringContaining('payment_reference') }));
  expect(state.writes).toHaveLength(2);
  expect(state.writes[1].value).toMatchObject({ access_status: 'active', access_granted_at: expect.any(String), self_pay_application_verified_at: expect.any(String) });
  expect(enrollment.payment_reference).toBe('invoice');
  expect(state.welcome).toHaveBeenCalledWith(db, 'e');
});

it.each([
  { amount_cents: 498000, balance: 0, recurringRequired: false },
  { amount_cents: 60000, balance: 4380, recurringRequired: true },
])('uses the verified tuition total to distinguish $amount_cents cents from full payment', async ({ amount_cents, balance, recurringRequired }) => {
  await fulfillPaidBillingInvoice(db, {
    billing_invoice_id: 'invoice', fulfillment_type: 'program_enrollment',
    payload: { enrollment_id: 'e', student_id: 'u', amount_cents, total_tuition_cents: 498000 },
  });
  expect(enrollment).toMatchObject({ total_program_fee: 4980, amount_paid: amount_cents / 100, balance_remaining: balance });
  const requirement = resolveLearnerBillingRequirement({ role: 'apprentice', enrollments: [enrollment as any] });
  expect(requirement.required).toBe(recurringRequired);
});

it('does not invent a tuition balance for legacy invoices without a total', async () => {
  await fulfillPaidBillingInvoice(db, { billing_invoice_id: 'invoice', fulfillment_type: 'program_enrollment',
    payload: { enrollment_id: 'e', student_id: 'u', amount_cents: 60000 } });
  expect(enrollment).not.toHaveProperty('balance_remaining');
  expect(resolveLearnerBillingRequirement({ role: 'apprentice', enrollments: [enrollment as any] }).required).toBe(true);
});


it.each([
  { student_id: 'different' }, { program_id: 'different' }, { status: 'suspended' },
  { revoked_at: '2026-10-01' }, { payment_status: 'paid', payment_reference: 'other' },
  { funding_source: 'wioa' },
])('rejects delivery for an ineligible or mismatched enrollment %j', async changes => {
  Object.assign(enrollment, changes);
  await expect(fulfillPaidBillingInvoice(db, { billing_invoice_id: 'invoice', fulfillment_type: 'program_enrollment',
    payload: { enrollment_id: 'e', student_id: 'u', program_id: 'program', amount_cents: 60000 } })).rejects.toThrow();
  expect(state.writes).toEqual([]);
  expect(state.welcome).not.toHaveBeenCalled();
});
