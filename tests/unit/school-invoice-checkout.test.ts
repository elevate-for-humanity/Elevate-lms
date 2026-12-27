import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({ assigned: true, nail: false, barber: false, catalog: {} as Record<string, unknown>, schedule: vi.fn(), tables: [] as string[], createInvoice: vi.fn() }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: vi.fn(async () => null) }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: 'student', email: 'student@example.test' } } }) },
  from(table: string) {
    const q: any = { select: () => q, eq: () => q, in: () => q,
      maybeSingle: async () => ({ data: table === 'profiles' ? { email: 'student@example.test', full_name: 'Test student' } : null }) };
    return q;
  },
}) }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({
  from(table: string) {
    state.tables.push(table);
    const q: any = { select: () => q, eq: () => q, in: () => q, update: () => q, insert: () => q, upsert: (row: unknown) => { state.schedule(row); return { error: null }; },
      single: async () => ({ data: { id: 'enrollment' }, error: null }),
      maybeSingle: async () => ({ error: null, data: table === 'programs' ? {
        id: state.barber ? 'barber' : state.nail ? 'nails' : 'fb36dbf1-db3c-4d34-adf9-3f98f397d371', title: state.barber ? 'Barber' : state.nail ? 'Nails' : 'CNA', slug: state.barber ? 'barber-apprenticeship' : state.nail ? 'nail-technician-apprenticeship' : 'cna', price: state.barber ? 4980 : state.nail ? 6000 : 1100, status: 'active',
        ...state.catalog,
      } : state.assigned ? { id: 'assignment' } : null }) };
    return q;
  },
}) }));
vi.mock('@/lib/billing/providers/quickbooks', () => ({ createQuickBooksBillingProvider: () => ({ createManualInvoice: state.createInvoice }) }));
vi.mock('@/lib/affirm/client', () => ({ affirm: {} }));
vi.mock('@/lib/secrets', () => ({ hydrateProcessEnv: vi.fn() }));

import { POST } from '../../apps/marketing/app/api/programs/enroll/checkout/route';
const request = (extra = {}) => new NextRequest('https://www.elevateforhumanity.org/api/programs/enroll/checkout', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ program_id: 'fb36dbf1-db3c-4d34-adf9-3f98f397d371', payment_method: 'quickbooks', ...extra }),
});

describe('school invoice tuition checkout', () => {
  beforeEach(() => {
    state.catalog = {};
    state.assigned = true; state.nail = false; state.barber = false; state.schedule.mockClear(); state.tables = [];
    state.createInvoice.mockReset().mockImplementation(async (input: { lines: Array<{ unitAmountCents: number }> }) => ({ providerInvoiceId: '42', paymentUrl: 'https://example.test/pay', totalCents: input.lines.reduce((sum, line) => sum + line.unitAmountCents, 0) }));
  });
  it('creates the $2,200 Elevate invoice without requiring a school checkout or PayPal payout account', async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, url: 'https://example.test/pay' });
    expect(state.createInvoice).toHaveBeenCalledOnce();
    const input = state.createInvoice.mock.calls[0][0];
    expect(input.lines[0].unitAmountCents).toBe(220000);
    expect(input.fulfillment.payload.program_holder_id).toBe('ac01769d-c1d9-496c-981e-f7963e6d0f48');
    expect(state.tables).not.toContain('payout_schedules');
    expect(state.tables).not.toContain('program_holder_payouts');
  });
  it('does not issue a school-program invoice when its assignment is inactive', async () => {
    state.assigned = false;
    expect((await POST(request())).status).toBe(409);
    expect(state.createInvoice).not.toHaveBeenCalled();
  });
  it.each(['cosmetology-apprenticeship', 'esthetician-apprenticeship', 'nail-technician-apprenticeship'])('invoices the $600 deposit and retains the $5,400 balance for %s', async slug => {
    state.nail = true;
    state.catalog = { slug };
    expect((await POST(request({ program_id: 'nails', payment_plan: 'installments' }))).status).toBe(200);
    const input = state.createInvoice.mock.calls[0][0];
    expect(input.lines[0].unitAmountCents).toBe(60000);
    expect(input.fulfillment.payload.amount_cents).toBe(60000);
    expect(state.schedule).toHaveBeenCalledWith(expect.objectContaining({ amount_cents: 10000, remaining_invoices: 54, cadence: 'weekly', fulfillment_payload: expect.objectContaining({ amount_cents: 10000, remaining_tuition_cents: 540000, total_tuition_cents: 600000, initial_payment_amount_cents: 60000 }) }));
  });
  it.each([{ enrollment_state: 'closed' }, { price: Number.MAX_VALUE }, { price: 'missing' }])(
    'rejects an unavailable quote at checkout before creating an invoice or schedule (%j)', async catalog => {
      state.nail = true;
      state.catalog = catalog;
      const response = await POST(request({ program_id: 'nails', payment_plan: 'installments' }));
      expect([400, 409]).toContain(response.status);
      expect(state.createInvoice).not.toHaveBeenCalled();
      expect(state.schedule).not.toHaveBeenCalled();
    },
  );
  it('rejects a reused QuickBooks invoice with mismatched payment terms', async () => {
    // This case must use an apprenticeship: ordinary programs cannot choose installments.
    state.nail = true;
    state.createInvoice.mockResolvedValueOnce({ providerInvoiceId: 'old', paymentUrl: 'https://example.test/old', totalCents: 35000 });
    const response = await POST(request({ program_id: 'nails', payment_plan: 'installments' }));
    expect(response.status).toBe(409);
    expect(state.schedule).not.toHaveBeenCalled();
  });
  it('defaults barber checkout to the $600 deposit and 29 weekly invoices', async () => {
    state.barber = true;
    expect((await POST(request({ program_id: 'barber' }))).status).toBe(200);
    expect(state.createInvoice.mock.calls[0][0].lines[0].unitAmountCents).toBe(60000);
    expect(state.schedule).toHaveBeenCalledWith(expect.objectContaining({ amount_cents: 15104, remaining_invoices: 29, cadence: 'weekly', fulfillment_payload: expect.objectContaining({ remaining_tuition_cents: 438000 }) }));
  });
  it('honors a larger down payment and explicitly authorizes revising the same wholly unpaid invoice', async () => {
    state.barber = true;
    expect((await POST(request({ program_id: 'barber', payment_plan: 'installments', down_payment_cents: 200000 }))).status).toBe(200);
    expect(state.createInvoice.mock.calls[0][0]).toMatchObject({ allowUnpaidProgramRevision: true, lines: [{ unitAmountCents: 200000 }] });
    expect(state.schedule).toHaveBeenCalledWith(expect.objectContaining({ amount_cents: 10276, cadence: 'weekly' }));
  });
  it.each([59999, 498001, 60000.5])('rejects an invalid custom deposit before creating any invoice', async down => {
    state.barber = true;
    expect((await POST(request({ program_id: 'barber', payment_plan: 'installments', down_payment_cents: down }))).status).toBe(400);
    expect(state.createInvoice).not.toHaveBeenCalled();
  });
  it('rejects partial tuition before creating an invoice', async () => {
    expect((await POST(request({ payment_plan: 'installments' }))).status).toBe(400);
    expect(state.createInvoice).not.toHaveBeenCalled();
  });
});
