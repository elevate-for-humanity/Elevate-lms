import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

// Regression coverage for the Dec 14 2026 applicant lockout: the student
// application flow (submit + document uploads) used to draw from the shared
// 'contact' rate-limit bucket (3 requests/minute per IP). An applicant's own
// identity-document uploads spent the allowance, so the final submission was
// rejected with 429 "Too many requests. Please try again later."
//
// Per the owner's direction the limiter is OFF the application flow entirely.
// To prove the routes no longer consult it, the limiter module is mocked with
// a spy that would 429 EVERY call: if any application-flow route still called
// applyRateLimit, its handler would fail immediately and the spy would count.
const state = vi.hoisted(() => ({
  limiterCalls: 0,
  existing: true,
  phone: '3175550100',
  inserts: [] as Record<string, unknown>[],
  paid: true,
  accessUrl: 'https://app.elevateforhumanity.org/lms/dashboard',
  provision: vi.fn(),
}));

vi.mock('@/lib/api/withRateLimit', () => ({
  applyRateLimit: async () => {
    state.limiterCalls += 1;
    return NextResponse.json(
      { error: 'Too many requests. Please try again later.' },
      { status: 429 },
    );
  },
}));

vi.mock('@/lib/enrollment/paid-application', () => ({
  verifyPaidApplication: async () =>
    state.paid
      ? {
          user: { id: 'learner' },
          invoice: {
            id: 'paid-hvac-invoice',
            status: 'paid',
            provider: 'quickbooks',
            total_cents: 350000,
            paid_at: '2026-11-21T14:00:00.000Z',
            customer_email: 'test@example.test',
            fulfillment_type: 'program_enrollment',
            fulfillment_payload: { program_id: 'hvac-program', program_slug: 'hvac-technician' },
          },
          enrollment: {
            id: 'verified-enrollment',
            status: 'pending',
            payment_reference: 'paid-hvac-invoice',
          },
        }
      : null,
  activatePaidApplication: async () => state.accessUrl,
}));
vi.mock('@/lib/rate-limit', () => ({ getRedisClient: () => null }));
vi.mock('@/lib/programs/program-state', () => ({ getProgramEnrollmentState: () => 'open' }));
vi.mock('@/lib/email/sendgrid', () => ({ sendEmail: async () => ({ success: true }) }));
vi.mock('@/lib/enrollment/provision-account', () => ({ provisionAccount: state.provision }));
vi.mock('@/lib/audit/withApiAudit', () => ({
  withApiAudit: (_path: string, handler: unknown) => handler,
}));
vi.mock('@/lib/api/withAudit', () => ({ auditMutation: vi.fn() }));
vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('@/lib/api/internal-fetch', () => ({
  internalFetch: async () => ({
    status: 200,
    json: async () => ({ ok: true, id: 'saved-application' }),
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  getAdminClient: async () => ({
    storage: {
      from: () => ({
        upload: async () => ({ data: {}, error: null }),
        remove: async () => ({ data: [], error: null }),
      }),
    },
    from(table: string) {
      let selection = '';
      let inserted = false;
      const query: any = {
        select(value: string) {
          selection = value;
          return query;
        },
        eq: () => query,
        ilike: () => query,
        update: () => query,
        or: () => query,
        neq: () => query,
        gte: () => query,
        not: () => query,
        order: () => query,
        limit: () => query,
        insert(payload: Record<string, unknown>) {
          inserted = true;
          if (table === 'applications') state.inserts.push(payload);
          return query;
        },
        single() {
          if (table === 'documents') {
            return Promise.resolve({ data: { id: 'doc-1' }, error: null });
          }
          return query.maybeSingle();
        },
        then(resolve: (value: unknown) => unknown) {
          const data =
            table === 'applications' && state.existing && selection.includes('reference_number')
              ? [
                  {
                    id: 'saved-application',
                    reference_number: 'EFH-SAVED',
                    status: 'submitted',
                    program_id: 'hvac-program',
                    program_interest: 'HVAC Technician',
                    normalized_phone: state.phone,
                  },
                ]
              : [];
          return Promise.resolve({ data, error: null }).then(resolve);
        },
        async maybeSingle() {
          if (table === 'programs')
            return {
              data: {
                id: 'hvac-program',
                slug: 'hvac-technician',
                title: 'HVAC Technician',
                is_apprenticeship: false,
                is_free: false,
              },
              error: null,
            };
          if (table === 'billing_invoices')
            return {
              data: {
                id: 'paid-hvac-invoice',
                status: 'paid',
                total_cents: 350000,
                customer_email: 'test@example.test',
                fulfillment_type: 'program_enrollment',
                fulfillment_payload: { program_id: 'hvac-program', program_slug: 'hvac-technician' },
              },
              error: null,
            };
          if (table !== 'applications') return { data: null, error: null };
          const saved = {
            id: 'saved-application',
            reference_number: 'EFH-SAVED',
            status: 'submitted',
            program_interest: 'hvac-technician',
            funding_type: null,
            payment_status: null,
            normalized_phone: state.phone,
          };
          return {
            data:
              inserted ||
              (state.existing && (selection === 'id' || selection.includes('reference_number')))
                ? saved
                : null,
            error: null,
          };
        },
      };
      return query;
    },
  }),
}));

import { POST as submitApplication } from '../../apps/marketing/app/api/applications/route';
import { POST as uploadIdentityDocument } from '../../apps/marketing/app/api/applications/identity-document/route';
import { POST as submitViaAlias } from '../../apps/marketing/app/api/apply/student/route';

const submitRequest = () =>
  new Request('https://www.elevateforhumanity.org/api/applications', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://www.elevateforhumanity.org',
      'x-forwarded-for': '198.51.100.77',
    },
    body: JSON.stringify({
      firstName: 'Test',
      lastName: 'Applicant',
      email: 'test@example.test',
      phone: '3175550100',
      program: 'hvac-technician',
      dateOfBirth: '1990-01-01',
      address: '123 Test Street',
      city: 'Indianapolis',
      state: 'IN',
      zip: '46204',
      applicationIntent: 'enrollment',
      applicationCertification: true,
      billingInvoiceId: 'paid-hvac-invoice',
    }),
  });

// The handler only reads req.formData(). A real Request cannot round-trip
// FormData in this repo's jsdom test environment, so — like the existing
// application-interview-documents-route tests — the request is duck-typed
// with a real File value.
const uploadRequest = (identityPart: string) => {
  const values: Record<string, unknown> = {
    email: 'test@example.test',
    program: 'hvac-technician',
    identityPart,
    file: new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], `${identityPart}.jpg`, {
      type: 'image/jpeg',
    }),
  };
  return {
    formData: async () => ({ get: (key: string) => values[key] ?? null }),
  } as unknown as Request;
};

beforeEach(() => {
  state.limiterCalls = 0;
  state.existing = true;
  state.paid = true;
  state.phone = '3175550100';
  state.inserts = [];
  state.provision.mockReset();
});

describe('application flow has no rate limiter (Dec 14 2026 lockout fix)', () => {
  it('lets an applicant upload ID front, back, selfie — plus retakes — with no limiter interference', async () => {
    for (const part of ['front', 'back', 'selfie', 'front', 'back', 'selfie']) {
      const response = await uploadIdentityDocument(uploadRequest(part));
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ ok: true });
    }
    expect(state.limiterCalls).toBe(0);
  });

  it('lets the same applicant submit (and retry) right after the uploads', async () => {
    for (const part of ['front', 'back', 'selfie']) {
      const upload = await uploadIdentityDocument(uploadRequest(part));
      expect(upload.status).toBe(200);
    }
    // The exact sequence that used to 429: uploads inside one minute, then
    // the submission — plus the retries/double-taps a frustrated applicant
    // makes when a submit appears to hang.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await submitApplication(submitRequest());
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ ok: true, existing: true });
    }
    expect(state.limiterCalls).toBe(0);
  });

  it('lets program-page applicants submit through the /api/apply/student alias', async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await submitViaAlias(
        new Request('https://www.elevateforhumanity.org/api/apply/student', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': '198.51.100.77',
          },
          body: JSON.stringify({ email: 'test@example.test', program: 'cosmetology' }),
        }),
      );
      expect(response.status).toBe(200);
    }
    expect(state.limiterCalls).toBe(0);
  });

  it('keeps the limiter out of every application-flow route source', () => {
    const routeFiles = [
      'apps/marketing/app/api/applications/route.ts',
      'apps/marketing/app/api/applications/identity-document/route.ts',
      'apps/marketing/app/api/applications/wioa/route.ts',
      'apps/marketing/app/api/applications/transfer-hours-document/route.ts',
      'apps/marketing/app/api/apply/student/route.ts',
    ];
    for (const file of routeFiles) {
      const source = readFileSync(file, 'utf8');
      expect(source, file).not.toContain('applyRateLimit');
      expect(source, file).not.toContain('withRateLimit');
    }
  });
});
