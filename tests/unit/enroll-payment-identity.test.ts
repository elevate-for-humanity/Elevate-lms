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
  schedule: vi.fn(),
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
          data: table === 'profiles' ? state.profile : null,
          error: null,
        }),
      };
      return q;
    },
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    from(table: string) {
      const q: any = {
        select: () => q,
        eq: () => q,
        in: () => q,
        update: () => q,
        insert: () => q,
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
          if (table === 'applications') return { data: state.application, error: null };
          // The CNA fixture program is an Enchanted Hearts partner program;
          // its holder assignment must read as active (same as the existing
          // school-invoice checkout test's mock).
          if (table === 'program_holder_programs') return { data: { id: 'assignment' }, error: null };
          return { data: null, error: null };
        },
      };
      return q;
    },
  }),
}));
vi.mock('@/lib/billing/providers/quickbooks', () => ({
  createQuickBooksBillingProvider: () => ({ createManualInvoice: state.createInvoice }),
}));
vi.mock('@/lib/affirm/client', () => ({
  affirm: { tryLateConfig: () => {}, isConfigured: () => true },
}));
vi.mock('@/lib/secrets', () => ({ hydrateProcessEnv: vi.fn(async () => {}) }));

import { POST } from '../../apps/marketing/app/api/programs/enroll/checkout/route';
import {
  PAYER_IDENTITY_REQUIRED_ERROR,
  resolvePayerIdentity,
} from '../../lib/billing/payer-identity';
import { paymentSetupTarget } from '../../lib/enrollment/payment-setup-target';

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
    state.application = null;
    state.schedule.mockClear();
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

  it('pay in full: creates the invoice with the payer identity collected on the enroll page', async () => {
    // A session whose auth user and profile carry no email: before the fix
    // this died behind the generic "Failed to create QuickBooks invoice".
    state.user = { id: 'student', email: null };
    state.profile = null;
    const response = await POST(request({ ...PAYER }));
    expect(response.status).toBe(200);
    expect(state.createInvoice).toHaveBeenCalledOnce();
    const input = state.createInvoice.mock.calls[0][0];
    expect(input.customer).toMatchObject({
      displayName: 'Jordan Payer',
      email: 'jordan@example.test',
    });
    // The CNA fixture is a partner program; its retail price is $2,200.
    expect(input.lines[0].unitAmountCents).toBe(220000);
  });

  it('deposit + payment plan: creates the deposit invoice with the payer identity', async () => {
    state.user = { id: 'student', email: null };
    state.profile = null;
    state.program = 'nail';
    const response = await POST(
      request({ program_id: 'nails', payment_plan: 'installments', ...PAYER }),
    );
    expect(response.status).toBe(200);
    const input = state.createInvoice.mock.calls[0][0];
    expect(input.customer).toMatchObject({
      displayName: 'Jordan Payer',
      email: 'jordan@example.test',
    });
    expect(input.lines[0].unitAmountCents).toBe(60000);
    expect(state.schedule).toHaveBeenCalled();
  });

  it('Affirm: creates the invoice with the payer identity', async () => {
    state.user = { id: 'student', email: null };
    state.profile = null;
    const response = await POST(
      request({ payment_method: 'affirm', payment_plan: 'full', ...PAYER }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.url).toContain('/account/payment-methods');
    const input = state.createInvoice.mock.calls[0][0];
    expect(input.customer).toMatchObject({
      displayName: 'Jordan Payer',
      email: 'jordan@example.test',
    });
  });

  it('missing identity from every source: specific error, no invoice attempted', async () => {
    state.user = { id: 'student', email: null };
    state.profile = null;
    const response = await POST(request());
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe(PAYER_IDENTITY_REQUIRED_ERROR);
    expect(state.createInvoice).not.toHaveBeenCalled();
  });

  it('no session but a payer identity: specific account-required answer, not a bare 401', async () => {
    state.user = null;
    state.profile = null;
    const response = await POST(request({ ...PAYER }));
    expect(response.status).toBe(401);
    const body = await response.json();
    expect(body.code).toBe('account_required');
    expect(body.error).not.toBe('Unauthorized');
    expect(body.error).toContain('Sign in');
  });

  it('invoice failure surfaces the real provider error, not the generic string', async () => {
    state.createInvoice.mockRejectedValueOnce(
      new Error('QuickBooks fault: the customer email was rejected by the provider'),
    );
    const response = await POST(request());
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.error).toBe('QuickBooks fault: the customer email was rejected by the provider');
    expect(body.error).not.toBe('Failed to create QuickBooks invoice');
  });

  it('submitted application identity is used when the applicant arrives from the pay path', async () => {
    state.user = { id: 'student', email: null };
    state.profile = null;
    state.application = {
      first_name: 'Applied',
      last_name: 'Applicant',
      email: 'applicant@example.test',
    };
    const response = await POST(request({ application_ref: 'EFH-TEST-1' }));
    expect(response.status).toBe(200);
    const input = state.createInvoice.mock.calls[0][0];
    expect(input.customer).toMatchObject({
      displayName: 'Applied Applicant',
      email: 'applicant@example.test',
    });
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

  it('prefers session, then application, then form', () => {
    expect(
      resolvePayerIdentity({
        sessionEmail: 'session@example.test',
        applicationEmail: 'app@example.test',
        payerEmail: 'form@example.test',
      })?.source,
    ).toBe('session');
    expect(
      resolvePayerIdentity({ applicationEmail: 'app@example.test', payerEmail: 'form@example.test' })
        ?.email,
    ).toBe('app@example.test');
  });
});

describe('payment-setup post-submission pay path', () => {
  it('carries the application reference and payer identity to the enroll page', () => {
    const target = paymentSetupTarget(
      'barber-apprenticeship',
      '?ref=EFH-TEST-1&payer_name=Jordan%20Payer&payer_email=jordan%40example.test&utm_source=ad',
    );
    expect(target.startsWith('/enroll/barber-apprenticeship?')).toBe(true);
    expect(target).toContain('ref=EFH-TEST-1');
    expect(target).toContain('payer_email=jordan%40example.test');
    expect(target).not.toContain('utm_source');
    expect(target).not.toContain('/login');
  });

  it('falls back to the bare enroll path when there is no checkout context', () => {
    expect(paymentSetupTarget('cna', '')).toBe('/enroll/cna');
  });
});
