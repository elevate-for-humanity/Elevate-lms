import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The approval pipeline's payment gate must run on QuickBooks + PayPal only.
 * Before this fix, lib/enrollment/approve.ts looked for a paid row in
 * provider_sessions_staging — a table no live checkout writes to (billing is
 * QuickBooks + PayPal only) — so self-pay applicants could never be approved
 * and never received a working payment link.
 */

const QB_PAYMENT_URL = 'https://quickbooks.intuit.com/pay/inv-1';

const state = vi.hoisted(() => ({
  createManualInvoice: vi.fn(),
  tablesAccessed: [] as string[],
  invoiceRows: [] as any[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('@/lib/enrollment/partner-routing', () => ({
  attachPartnerRouting: vi.fn(async () => {}),
}));
vi.mock('@/lib/portal/router', () => ({
  cachePortalTypeForEnrollment: vi.fn(async () => {}),
}));
vi.mock('@/lib/enrollment/ensure-digital-binder', () => ({
  ensureDigitalBinder: vi.fn(async () => ({ binderId: null })),
}));
vi.mock('@/lib/enrollment/primary-tenant', () => ({
  primaryProfileTenant: vi.fn(async () => 'tenant-1'),
}));
vi.mock('@/lib/enrollment/account-links', () => ({
  generateEnrollmentPasswordSetupLink: vi.fn(async () => null),
}));
vi.mock('@/lib/identity/application-identity', () => ({
  assembleApplicationIdentity: vi.fn(async () => {}),
}));
vi.mock('@/lib/learner/approved-paid-admission.mjs', () => ({
  isStateFunded: (source: unknown) => {
    const key = String(source ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    return ['wioa', 'wrg', 'workone', 'jri'].some((code) => key === code || key.startsWith(code));
  },
}));
vi.mock('@/lib/billing/providers/quickbooks', () => ({
  createQuickBooksBillingProvider: () => ({
    provider: 'quickbooks',
    createManualInvoice: state.createManualInvoice,
  }),
}));
vi.mock('@/lib/store/customer-billing', () => ({
  quickBooksPaymentHref: (value: unknown) => {
    if (typeof value !== 'string') return null;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && url.hostname.endsWith('intuit.com') ? url.href : null;
    } catch {
      return null;
    }
  },
}));
vi.mock('@/lib/programs/deposit-policy', () => ({
  getInitialProgramInvoiceCents: (slug: string, tuitionCents: number) =>
    /apprentice/i.test(slug)
      ? Math.min(Math.max(0, tuitionCents), 60000)
      : Math.ceil(tuitionCents / 4),
}));
vi.mock('@/lib/programs/paid-intake-policy.mjs', () => ({
  paidInvoiceMatchesProgram: (invoice: any, program: any, email: string) => {
    if (!invoice || invoice.status !== 'paid' || !(Number(invoice.total_cents) > 0)) return false;
    if (!['program_enrollment', 'apprenticeship_deposit'].includes(invoice.fulfillment_type)) return false;
    const payload = invoice.fulfillment_payload || {};
    const slug = String(payload.program_slug || '').trim().toLowerCase();
    const id = String(payload.program_id || '');
    if ((!slug && !id) || (slug && slug !== program.slug) || (id && id !== program.id)) return false;
    const normalize = (value: unknown) => String(value || '').trim().toLowerCase();
    return Boolean(normalize(email)) && normalize(invoice.customer_email) === normalize(email);
  },
}));

import { approveApplication } from '@/lib/enrollment/approve';
import { isFundedFundingType } from '@/lib/enrollment/application-payment';

const PROGRAM = {
  id: 'prog-1',
  slug: 'hvac-technician',
  tenant_id: 'tenant-1',
  title: 'HVAC Technician',
  price: 4000,
  tuition: 4000,
  total_cost: 4000,
  is_free: false,
  is_apprenticeship: false,
};

function applicationRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'app-1',
    status: 'submitted',
    email: 'sam@example.com',
    first_name: 'Sam',
    last_name: 'Lee',
    phone: '555-0100',
    funding_type: 'self_pay',
    funding_source: null,
    funding_verified: false,
    has_workone_approval: false,
    payment_status: 'pending',
    payment_provider: null,
    program_id: 'prog-1',
    program_slug: 'hvac-technician',
    ...overrides,
  };
}

class Builder {
  filters: Array<[string, unknown]> = [];
  constructor(
    private db: FakeDb,
    private table: string,
  ) {}
  select() { return this; }
  insert() { return this; }
  update() { return this; }
  upsert() { return this; }
  eq(column: string, value: unknown) { this.filters.push([column, value]); return this; }
  in() { return this; }
  is() { return this; }
  order() { return this; }
  limit() { return this; }
  async maybeSingle() { return this.db.resolveSingle(this.table, this); }
  async single() { return this.db.resolveSingle(this.table, this); }
  then(resolve: (value: unknown) => unknown) {
    return Promise.resolve(this.db.resolveList(this.table, this)).then(resolve);
  }
}

class FakeDb {
  app: Record<string, unknown> = applicationRow();
  auth = { admin: { listUsers: async () => ({ data: { users: [] } }) } };
  from(table: string) {
    state.tablesAccessed.push(table);
    return new Builder(this, table);
  }
  resolveSingle(table: string, _builder: Builder) {
    if (table === 'applications') return { data: this.app, error: null };
    if (table === 'programs') return { data: PROGRAM, error: null };
    if (table === 'profiles') return { data: { id: 'user-1', tenant_id: 'tenant-1' }, error: null };
    if (table === 'program_enrollments') return { data: { id: 'enr-1' }, error: null };
    return { data: null, error: null };
  }
  resolveList(table: string, builder: Builder) {
    if (table === 'lms_courses') return { data: [], error: null };
    if (table === 'billing_invoices') {
      const byApplication = builder.filters.find(([column]) => column.includes('application_id'));
      const byEmail = builder.filters.find(([column]) => column === 'customer_email');
      let rows = state.invoiceRows;
      if (byApplication) {
        rows = rows.filter((row) => row.fulfillment_payload?.application_id === byApplication[1]);
      } else if (byEmail) {
        rows = rows.filter((row) => row.customer_email === byEmail[1]);
      }
      return { data: rows, error: null };
    }
    return { data: null, error: null };
  }
}

beforeEach(() => {
  state.createManualInvoice.mockReset();
  state.createManualInvoice.mockResolvedValue({
    provider: 'quickbooks',
    providerInvoiceId: 'qb-inv-1',
    invoiceNumber: '1001',
    paymentUrl: QB_PAYMENT_URL,
    totalCents: 100000,
  });
  state.tablesAccessed = [];
  state.invoiceRows = [];
});

describe('application approval payment gate (QuickBooks/PayPal only)', () => {
  it('creates a QuickBooks payment link for an unpaid self-pay applicant instead of looking for a Stripe session', async () => {
    const db = new FakeDb();
    const result = await approveApplication(db as never, { applicationId: 'app-1' });

    expect(result.success).toBe(false);
    expect(result.paymentRequired).toBe(true);
    expect(result.paymentProvider).toBe('quickbooks');
    expect(result.paymentLink).toBe(QB_PAYMENT_URL);
    expect(result.paymentInvoiceId).toBe('qb-inv-1');
    expect(result.error).toContain('PAYMENT_REQUIRED');

    expect(state.createManualInvoice).toHaveBeenCalledTimes(1);
    const invoiceInput = state.createManualInvoice.mock.calls[0][0];
    expect(invoiceInput.idempotencyKey).toBe('application:app-1');
    expect(invoiceInput.customer.email).toBe('sam@example.com');
    // $4,000 tuition -> initial self-pay invoice is a quarter of tuition.
    expect(invoiceInput.lines[0].unitAmountCents).toBe(100000);
    expect(invoiceInput.fulfillment.type).toBe('program_enrollment');
    expect(invoiceInput.fulfillment.payload.application_id).toBe('app-1');
    expect(invoiceInput.fulfillment.payload.program_slug).toBe('hvac-technician');

    // The old Stripe evidence table is never touched anywhere in the path.
    expect(state.tablesAccessed).not.toContain('provider_sessions_staging');
  });

  it('approves a self-pay applicant with a paid QuickBooks invoice on file, creating no new invoice', async () => {
    state.invoiceRows = [
      {
        id: 'inv-1',
        provider: 'quickbooks',
        status: 'paid',
        total_cents: 100000,
        paid_at: new Date().toISOString(),
        customer_email: 'sam@example.com',
        fulfillment_type: 'program_enrollment',
        fulfillment_payload: { program_slug: 'hvac-technician', program_id: 'prog-1', amount_cents: 100000 },
      },
    ];
    const db = new FakeDb();
    const result = await approveApplication(db as never, { applicationId: 'app-1' });

    expect(result.success).toBe(true);
    expect(result.enrollmentId).toBe('enr-1');
    expect(state.createManualInvoice).not.toHaveBeenCalled();
    expect(state.tablesAccessed).not.toContain('provider_sessions_staging');
  });

  it('approves a workforce-funded applicant with no payment link and no deposit demand', async () => {
    const db = new FakeDb();
    db.app = applicationRow({ funding_type: 'wioa', payment_status: 'pending' });
    const result = await approveApplication(db as never, { applicationId: 'app-1' });

    expect(result.success).toBe(true);
    expect(result.paymentRequired).toBeUndefined();
    expect(result.paymentLink).toBeUndefined();
    expect(state.createManualInvoice).not.toHaveBeenCalled();
    // Funded paths skip the payment gate entirely — billing records are not
    // even consulted, and no invoice/deposit is created for them.
    expect(state.tablesAccessed).not.toContain('billing_invoices');
    expect(state.tablesAccessed).not.toContain('provider_sessions_staging');
  });

  it.each(['wioa', 'WIOA ITA', 'workone', 'wrg', 'agency_funding', 'employer', 'grant'])(
    'treats %s as a funded (non-self-pay) funding type',
    (funding) => {
      expect(isFundedFundingType(funding)).toBe(true);
    },
  );

  it('treats self-pay spellings as self-pay', () => {
    expect(isFundedFundingType('self_pay')).toBe(false);
    expect(isFundedFundingType('self-pay')).toBe(false);
    expect(isFundedFundingType('')).toBe(false);
    expect(isFundedFundingType(null)).toBe(false);
  });

  it('keeps the live approval path free of the Stripe session lookup', () => {
    const approveSource = readFileSync(resolve(process.cwd(), 'lib/enrollment/approve.ts'), 'utf8');
    expect(approveSource).not.toContain('provider_sessions_staging');
    expect(approveSource).not.toContain("from('stripe");
    expect(approveSource).not.toContain('No paid Stripe session');
    expect(approveSource).toContain('findPaidApplicationInvoice');
    expect(approveSource).toContain('createApplicationPaymentLink');

    const paymentSource = readFileSync(
      resolve(process.cwd(), 'lib/enrollment/application-payment.ts'),
      'utf8',
    );
    expect(paymentSource).not.toContain('provider_sessions_staging');
    expect(paymentSource).toContain("from '@/lib/billing/providers/quickbooks'");
    expect(paymentSource).toContain("'quickbooks', 'paypal'");
  });
});
