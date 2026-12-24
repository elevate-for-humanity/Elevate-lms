// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Register Section 14 (owner directive Dec 24, 2026): /api/applications is
// the STUDENT authority. Record type comes from the confirmed intent only.
// A non-student submission is rejected (409 INTENT_REROUTE) and re-routed to
// its own door — never silently re-stamped type='student'. This is the gate
// whose absence produced the six mis-stamped business rows dispositioned on
// Dec 24, 2026 (Adam Kriech et al.).

const insertedPayloads: Record<string, any>[] = [];
const queriedTables: string[] = [];

const PROGRAMS: Record<string, any> = {
  'hvac-technician': { id: 'prog-hvac', slug: 'hvac-technician', title: 'HVAC Technician', is_apprenticeship: false, is_free: false, price: 5000, tuition: 5000, total_cost: 5000 },
};

function makeDb() {
  return {
    from(table: string) {
      queriedTables.push(table);
      let op = 'select';
      let payload: any = null;
      const chain: any = {
        select: () => chain,
        eq: () => chain,
        neq: () => chain,
        or: () => chain,
        not: () => chain,
        order: () => chain,
        gte: () => chain,
        lt: () => chain,
        lte: () => chain,
        is: () => chain,
        limit: () => chain,
        range: () => chain,
        in: () => chain,
        insert: (p: any) => { op = 'insert'; payload = p; return chain; },
        update: (p: any) => { op = 'update'; payload = p; return chain; },
        maybeSingle: async () => {
          if (table === 'programs') return { data: PROGRAMS['hvac-technician'], error: null };
          if (table === 'applications' && op === 'insert') {
            insertedPayloads.push(payload);
            return { data: { id: 'app-1', email: payload.email, program_interest: payload.program_interest }, error: null };
          }
          return { data: null, error: null };
        },
        single: async () => ({ data: { id: 'row-1' }, error: null }),
        then: (res: any, rej: any) =>
          Promise.resolve(table === 'applications' && op === 'select' ? { data: [], error: null } : { data: null, error: null }).then(res, rej),
      };
      return chain;
    },
  };
}

vi.mock('@/lib/supabase/admin', () => ({ getAdminClient: async () => makeDb() }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/logger', () => ({ logger: { info: () => undefined, warn: () => undefined, error: () => undefined } }));
vi.mock('@/lib/rate-limit', () => ({ getRedisClient: () => null }));
vi.mock('@/lib/audit/withApiAudit', () => ({ withApiAudit: (_name: string, handler: any) => handler }));
vi.mock('@/lib/email/sendgrid', () => ({ sendEmail: async () => ({ success: true }) }));
vi.mock('@/lib/admissions/status-emails', () => ({ logCommunication: async () => undefined }));
vi.mock('@/lib/admissions/queue-application-submission', () => ({ enqueueApplicationSubmission: async () => undefined }));
vi.mock('@/lib/enrollment/provision-account', () => ({ provisionAccount: async () => ({ userId: null, passwordSetupLink: null }) }));
vi.mock('@/lib/enrollment/paid-application', () => ({ verifyPaidApplication: async () => false, activatePaidApplication: async () => null }));
vi.mock('@/lib/programs/program-state', () => ({ getProgramEnrollmentState: async () => 'open' }));

import { POST } from '@/apps/marketing/app/api/applications/route';

function submit(body: Record<string, any>) {
  const origin = 'https://www.elevateforhumanity.org';
  const req = new Request(origin + '/api/applications', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({
      firstName: 'Biz', lastName: 'Owner', email: 'owner@example.com', phone: '3175550100',
      dateOfBirth: '1990-01-01', address: '1 Main St', city: 'Indianapolis', state: 'IN', zip: '46204',
      program: 'hvac-technician', programSlug: 'hvac-technician', applicationCertification: true,
      ...body,
    }),
  });
  return POST(req as any);
}

beforeEach(() => {
  insertedPayloads.length = 0;
  queriedTables.length = 0;
});

describe('POST /api/applications — Section 14 intent gate', () => {
  it('rejects an employer-application source and re-routes to the employer door', async () => {
    const res = await submit({ source: 'employer-application', programInterest: 'Employer Partnership' });
    const data = await res.json();
    expect(res.status).toBe(409);
    expect(data.code).toBe('INTENT_REROUTE');
    expect(data.redirect).toBe('/apply/employer');
    expect(insertedPayloads).toHaveLength(0);
  });

  it('rejects a program-holder source and re-routes to the holder door', async () => {
    const res = await submit({ source: 'program-holder-application', programInterest: 'Program Holder' });
    const data = await res.json();
    expect(res.status).toBe(409);
    expect(data.code).toBe('INTENT_REROUTE');
    expect(data.redirect).toBe('/apply/program-holder');
    expect(insertedPayloads).toHaveLength(0);
  });

  it('rejects a declared host_shop intent and re-routes to the host-shop door', async () => {
    const res = await submit({ applicationType: 'host_shop' });
    const data = await res.json();
    expect(res.status).toBe(409);
    expect(data.redirect).toBe('/partners/host-shop/apply');
    expect(insertedPayloads).toHaveLength(0);
  });

  it('rejects a business program interest even with no declared intent', async () => {
    const res = await submit({ programInterest: 'Employer Partnership', program: 'Employer Partnership' });
    expect(res.status).toBe(409);
    expect(insertedPayloads).toHaveLength(0);
  });

  it('a genuine student submission still lands, typed from the confirmed intent', async () => {
    const res = await submit({ applicationIntent: 'inquiry', fundingType: 'self_pay', source: 'intake-form' });
    expect(res.status).toBe(200);
    expect(insertedPayloads).toHaveLength(1);
    expect(insertedPayloads[0].type).toBe('student');
  });
});
