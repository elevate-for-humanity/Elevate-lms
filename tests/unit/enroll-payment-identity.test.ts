import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const PROGRAMS = {
  cna: {
    id: 'fb36dbf1-db3c-4d34-adf9-3f98f397d371',
    title: 'CNA',
    slug: 'cna',
    price: 1100,
    status: 'active',
  },
  barber: { id: 'barber', title: 'Barber', slug: 'barber-apprenticeship', price: 4980, status: 'active' },
  cosmetology: { id: 'cosmetology', title: 'Cosmetology', slug: 'cosmetology-apprenticeship', price: 6000, status: 'active' },
  esthetician: { id: 'esthetician', title: 'Esthetician', slug: 'esthetician-apprenticeship', price: 6000, status: 'active' },
  nail: {
    id: 'nails',
    title: 'Nails',
    slug: 'nail-technician-apprenticeship',
    price: 6000,
    status: 'active',
  },
} as const;

const state = vi.hoisted(() => ({
  user: null as null | { id: string; email?: string | null },
  profile: null as null | { email: string | null; full_name: string | null },
  program: 'cna' as keyof typeof PROGRAMS,
  application: null as null | { first_name: string; last_name: string; email: string },
  createInvoice: vi.fn(),
  adminClient: vi.fn(),
  applicationRead: vi.fn(),
  enrollmentLookupError: null as null | { message: string },
  existingEnrollment: null as null | { id: string; status: string },
  enrollmentInsert: vi.fn(),
  schedule: vi.fn(),
  affirmConfigured: true,
}));

vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: vi.fn(async () => null) }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user } }) },
    from(table: string) {
      const q: any = {
        select: () => q,
        eq: () => q,
        in: () => q,
        maybeSingle: async () => ({
          data: table === 'profiles' ? state.profile : table === 'program_enrollments' ? state.existingEnrollment : null,
          error: table === 'program_enrollments' ? state.enrollmentLookupError : null,
        }),
      };
      return q;
    },
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => {
    state.adminClient();
    return {
    from(table: string) {
      const q: any = {
        select: () => q,
        eq: () => q,
        in: () => q,
        update: () => q,
        insert: (row: unknown) => {
          if (table === 'program_enrollments') state.enrollmentInsert(row);
          return q;
        },
        upsert: (row: unknown) => {
          state.schedule(row);
          return Promise.resolve({ error: null });
        },
        single: async () => ({
          data: { id: table === 'billing_invoices' ? 'billing-invoice' : 'enrollment' },
          error: null,
        }),
        maybeSingle: async () => {
          if (table === 'programs') return { data: PROGRAMS[state.program], error: null };
          if (table === 'applications') {
            state.applicationRead();
            return { data: state.application, error: null };
          }
          // The CNA fixture program is an Enchanted Hearts partner program;
          // its holder assignment must read as active (same as the existing
          // school-invoice checkout test's mock).
          if (table === 'program_holder_programs') return { data: { id: 'assignment' }, error: null };
          return { data: null, error: null };
        },
      };
      return q;
    },
    };
  },
}));
vi.mock('@/lib/billing/providers/quickbooks', () => ({
  createQuickBooksBillingProvider: () => ({ createManualInvoice: state.createInvoice }),
}));
vi.mock('@/lib/affirm/client', () => ({
  affirm: { tryLateConfig: () => {}, isConfigured: () => state.affirmConfigured },
}));
vi.mock('@/lib/secrets', () => ({ hydrateProcessEnv: vi.fn(async () => {}) }));

import { POST } from '../../apps/marketing/app/api/programs/enroll/checkout/route';
import {
  ACCOUNT_EMAIL_REQUIRED_ERROR,
  resolvePayerIdentity,
} from '../../lib/billing/payer-identity';
import { enrollmentCheckoutReturn, paymentSetupTarget } from '../../lib/enrollment/payment-setup-target';

const CNA_ID = PROGRAMS.cna.id;
const request = (extra = {}) =>
  new NextRequest('https://www.elevateforhumanity.org/api/programs/enroll/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ program_id: CNA_ID, ...extra }),
  });

const PAYER = { payer_name: 'Jordan Payer', payer_email: 'jordan@example.test' };

describe('enroll checkout payer identity', () => {
  beforeEach(() => {
    state.user = { id: 'student', email: 'student@example.test' };
    state.profile = { email: 'student@example.test', full_name: 'Session Student' };
    state.program = 'cna';
    state.affirmConfigured = true;
    state.application = null;
    state.enrollmentLookupError = null;
    state.existingEnrollment = null;
    state.enrollmentInsert.mockClear();
    state.schedule.mockClear();
    state.adminClient.mockClear();
    state.applicationRead.mockClear();
    state.createInvoice
      .mockReset()
      .mockImplementation(
        async (input: { lines: Array<{ unitAmountCents: number }> }) => ({
          providerInvoiceId: '42',
          paymentUrl: 'https://example.test/pay',
          totalCents: input.lines.reduce((sum, line) => sum + line.unitAmountCents, 0),
        }),
      );
  });

  it('fails closed on an enrollment lookup error before creating records or invoices', async () => {
    state.enrollmentLookupError = { message: 'synthetic database outage' };
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(state.enrollmentInsert).not.toHaveBeenCalled();
    expect(state.createInvoice).not.toHaveBeenCalled();
    expect(state.schedule).not.toHaveBeenCalled();
  });

  it('does not reuse an unpaid checkout as an employer-funded enrollment', async () => {
    state.program = 'nail';
    state.existingEnrollment = { id: 'pending-payment', status: 'checkout_pending' };
    const response = await POST(request({ program_id: 'nails', funding_source: 'employer' }));
    expect(response.status).toBe(409);
    expect(state.enrollmentInsert).not.toHaveBeenCalled();
    expect(state.createInvoice).not.toHaveBeenCalled();
    expect(state.schedule).not.toHaveBeenCalled();
  });

  it('pay in full: uses the account email even when the profile email is stale', async () => {
    state.profile = { email: 'stale@example.test', full_name: 'Session Student' };
    const response = await POST(request({ ...PAYER }));
    expect(response.status).toBe(200);
    expect(state.createInvoice).toHaveBeenCalledOnce();
    const input = state.createInvoice.mock.calls[0][0];
    expect(input.customer).toMatchObject({
      displayName: 'Session Student',
      email: 'student@example.test',
    });
    expect(input.lines[0].unitAmountCents).toBe(220000);
  });

  it('deposit + payment plan: uses the same account identity for invoice and schedule', async () => {
    state.program = 'nail';
    const response = await POST(
      request({ program_id: 'nails', payment_plan: 'installments', ...PAYER }),
    );
    expect(response.status).toBe(200);
    const input = state.createInvoice.mock.calls[0][0];
    expect(input.customer).toMatchObject({
      displayName: 'Session Student',
      email: 'student@example.test',
    });
    expect(input.lines[0].unitAmountCents).toBe(60000);
    expect(state.schedule).toHaveBeenCalledWith(expect.objectContaining({
      customer_email: 'student@example.test',
      customer_name: 'Session Student',
    }));
  });

  const beautyPrograms = ['barber', 'cosmetology', 'esthetician', 'nail'] as const;

  it.each(beautyPrograms)('%s rejects installment financing before any enrollment or invoice write', async key => {
    state.program = key;
    const response = await POST(request({ program_id: PROGRAMS[key].id, payment_method: 'affirm', payment_plan: 'installments' }));
    expect(response.status).toBe(400);
    expect(state.enrollmentInsert).not.toHaveBeenCalled();
    expect(state.createInvoice).not.toHaveBeenCalled();
    expect(state.schedule).not.toHaveBeenCalled();
  });

  it.each(beautyPrograms)('%s rejects unavailable financing before any enrollment or invoice write', async key => {
    state.program = key;
    state.affirmConfigured = false;
    const response = await POST(request({ program_id: PROGRAMS[key].id, payment_method: 'affirm', payment_plan: 'full' }));
    expect(response.status).toBe(503);
    expect(state.enrollmentInsert).not.toHaveBeenCalled();
    expect(state.createInvoice).not.toHaveBeenCalled();
    expect(state.schedule).not.toHaveBeenCalled();
  });

  it.each(beautyPrograms)('%s full tuition uses canonical QuickBooks invoice and remains payment pending', async key => {
    state.program = key;
    const program = PROGRAMS[key];
    const response = await POST(request({ program_id: program.id, payment_plan: 'full' }));
    expect(response.status).toBe(200);
    expect(state.enrollmentInsert).toHaveBeenCalledWith(expect.objectContaining({
      program_id: program.id, student_id: 'student', status: 'checkout_pending', payment_status: 'pending',
    }));
    expect(state.createInvoice).toHaveBeenCalledWith(expect.objectContaining({
      idempotencyKey: 'program:enrollment',
      lines: [expect.objectContaining({ unitAmountCents: program.price * 100 })],
      fulfillment: expect.objectContaining({ payload: expect.objectContaining({
        program_id: program.id, full_application_required: true, student_id: 'student',
        required_amount_cents: program.price * 100,
      }) }),
    }));
    expect(state.schedule).not.toHaveBeenCalled();
  });

  it.each(beautyPrograms)('%s deposit keeps the matching installment schedule paused until fulfillment', async key => {
    state.program = key;
    const program = PROGRAMS[key];
    const response = await POST(request({ program_id: program.id, payment_plan: 'installments' }));
    expect(response.status).toBe(200);
    expect(state.enrollmentInsert).toHaveBeenCalledWith(expect.objectContaining({
      program_id: program.id, student_id: 'student', status: 'checkout_pending', payment_status: 'pending',
    }));
    expect(state.createInvoice).toHaveBeenCalledWith(expect.objectContaining({
      idempotencyKey: 'program:enrollment',
      lines: [expect.objectContaining({ unitAmountCents: 60000 })],
      fulfillment: expect.objectContaining({ payload: expect.objectContaining({
        full_application_required: true, required_amount_cents: 60000, total_tuition_cents: program.price * 100,
      }) }),
    }));
    expect(state.schedule).toHaveBeenCalledWith(expect.objectContaining({
      status: 'paused',
      fulfillment_payload: expect.objectContaining({ remaining_tuition_cents: program.price * 100 - 60000 }),
    }));
  });

  it('Affirm: creates the invoice with the account identity', async () => {
    const response = await POST(
      request({ payment_method: 'affirm', payment_plan: 'full', ...PAYER }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.url).toContain('/account/payment-methods');
    expect(state.createInvoice.mock.calls[0][0].customer).toMatchObject({
      displayName: 'Session Student',
      email: 'student@example.test',
    });
  });

  it('missing identity from every source: specific error, no invoice attempted', async () => {
    state.user = { id: 'student', email: null };
    state.profile = null;
    const response = await POST(request());
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe(ACCOUNT_EMAIL_REQUIRED_ERROR);
    expect(state.createInvoice).not.toHaveBeenCalled();
  });

  it('no session but a payer identity: specific account-required answer, not a bare 401', async () => {
    state.user = null;
    state.profile = null;
    const response = await POST(request({ ...PAYER, application_ref: 'EFH-UNOWNED' }));
    expect(response.status).toBe(401);
    expect(state.adminClient).not.toHaveBeenCalled();
    expect(state.applicationRead).not.toHaveBeenCalled();
    expect(state.createInvoice).not.toHaveBeenCalled();
    const body = await response.json();
    expect(body.code).toBe('account_required');
    expect(body.error).not.toBe('Unauthorized');
    expect(body.error).toContain('Sign in');
  });

  it('does not expose raw provider or database errors to the browser', async () => {
    state.createInvoice.mockRejectedValueOnce(
      new Error('Provider fault: synthetic-sensitive-diagnostic'),
    );
    const response = await POST(request());
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.error).toBe('Checkout could not be completed. Please try again or contact admissions.');
    expect(body.error).not.toContain('synthetic-sensitive-diagnostic');
  });

  it('rejects an arbitrary application reference and form email as invoice identity', async () => {
    state.user = { id: 'student', email: null };
    state.profile = { email: 'unverified-profile@example.test', full_name: 'Session Student' };
    state.application = {
      first_name: 'Other',
      last_name: 'Applicant',
      email: 'other@example.test',
    };
    const response = await POST(request({ application_ref: 'EFH-UNOWNED', ...PAYER }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe(ACCOUNT_EMAIL_REQUIRED_ERROR);
    expect(state.applicationRead).not.toHaveBeenCalled();
    expect(state.createInvoice).not.toHaveBeenCalled();
    expect(state.schedule).not.toHaveBeenCalled();
  });

  it('session identity wins over form fields (paid-invoice verification matches the account email)', async () => {
    const response = await POST(request({ ...PAYER }));
    expect(response.status).toBe(200);
    const input = state.createInvoice.mock.calls[0][0];
    expect(input.customer).toMatchObject({
      displayName: 'Session Student',
      email: 'student@example.test',
    });
  });
});

describe('resolvePayerIdentity', () => {
  it('returns null when no source carries a valid email', () => {
    expect(resolvePayerIdentity({ payerName: 'No Email' })).toBeNull();
    expect(resolvePayerIdentity({ payerEmail: 'not-an-email' })).toBeNull();
  });

  it('never uses a form email to replace the account email or borrows an unrelated name', () => {
    expect(resolvePayerIdentity({ payerEmail: 'form@example.test' })).toBeNull();
    expect(resolvePayerIdentity({
      sessionEmail: 'session@example.test',
      payerEmail: 'other@example.test',
      payerName: 'Other Applicant',
    })).toEqual({
      displayName: 'session@example.test',
      email: 'session@example.test',
      source: 'session',
    });
    expect(resolvePayerIdentity({
      sessionEmail: 'session@example.test',
      payerEmail: ' SESSION@example.test ',
      payerName: 'Session Student',
    })?.displayName).toBe('Session Student');
  });
});

describe('payment-setup post-submission pay path', () => {
  it('carries the reference and payment choices but removes payer identity', () => {
    const target = paymentSetupTarget(
      'barber-apprenticeship',
      '?ref=EFH-TEST-1&payer_name=Jordan%20Payer&payer_email=jordan%40example.test&utm_source=ad&payment_plan=installments&funding=self_pay&down_payment=600',
    );
    expect(target.startsWith('/enroll/barber-apprenticeship?')).toBe(true);
    expect(target).toContain('ref=EFH-TEST-1');
    expect(target).toContain('payment_plan=installments');
    expect(target).toContain('funding=self_pay');
    expect(target).toContain('down_payment=600');
    expect(target).not.toContain('payer_email');
    expect(target).not.toContain('payer_name');
    expect(target).not.toContain('utm_source');
    expect(target).not.toContain('/login');
  });

  it('falls back to the bare enroll path when there is no checkout context', () => {
    expect(paymentSetupTarget('cna', '')).toBe('/enroll/cna');
  });
});

describe('Marketing checkout login return', () => {
  const marketing = 'https://www.elevateforhumanity.org';

  it('normalizes a relative or absolute enrollment URL and strips identity fields', () => {
    const path = '/enroll/barber-apprenticeship?funding=self_pay&payer_email=other%40example.test&payment_plan=full';
    const expected = marketing + '/enroll/barber-apprenticeship?payment_plan=full&funding=self_pay';
    expect(enrollmentCheckoutReturn(path, marketing)).toBe(expected);
    expect(enrollmentCheckoutReturn(marketing + path, marketing)).toBe(expected);
  });

  it('rejects off-origin, nested, and credential-bearing returns', () => {
    for (const path of [
      'https://evil.example/enroll/barber-apprenticeship',
      '//evil.example/enroll/barber-apprenticeship',
      'https://user@www.elevateforhumanity.org/enroll/barber-apprenticeship',
      '/enroll/barber-apprenticeship/extra',
      '/admin/dashboard',
    ]) expect(enrollmentCheckoutReturn(path, marketing)).toBeNull();
  });
});
