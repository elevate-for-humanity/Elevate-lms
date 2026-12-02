// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Pins the Phase 3.2 flag 2 repair (Devin; confirmed live 2026-12-01 with
// DB proof): a funded FULL application filed after a self-pay intake used
// to be silently discarded — /api/applications returned the old intake row
// untouched and routed the applicant to self-pay payment setup. The new
// funding must win: the same row is upgraded in place to a full funded
// application and the next step follows the NEW funding path.

const insertedPayloads: Record<string, any>[] = [];
const updatedPayloads: Record<string, any>[] = [];

const PROGRAMS: Record<string, any> = {
  'barber-apprenticeship': { id: 'prog-barber', slug: 'barber-apprenticeship', title: 'Barber Apprenticeship', is_apprenticeship: true, is_free: false, price: 4980, tuition: 4980, total_cost: 4980 },
};

const EXISTING_INTAKE = {
  id: 'app-existing',
  reference_number: 'EFH-TEST1',
  status: 'submitted',
  program_id: 'prog-barber',
  program_slug: 'barber-apprenticeship',
  program_interest: 'barber-apprenticeship',
  funding_type: 'self_pay',
  payment_status: null,
  normalized_phone: '3175550100',
  phone: '3175550100',
  metadata: {},
};

function makeDb() {
  return {
    from(table: string) {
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
        insert: (p: any) => { op = 'insert'; payload = p; insertedPayloads.push(p); return chain; },
        update: (p: any) => { op = 'update'; payload = p; updatedPayloads.push(p); return chain; },
        maybeSingle: async () => {
          if (table === 'programs') return { data: PROGRAMS['barber-apprenticeship'], error: null };
          if (table === 'applications' && op === 'insert') {
            return { data: { id: 'app-new', email: payload.email, program_interest: payload.program_interest }, error: null };
          }
          return { data: null, error: null };
        },
        single: async () => ({ data: { id: 'row-1' }, error: null }),
        then: (res: any, rej: any) =>
          Promise.resolve(
            table === 'applications' && op === 'select'
              ? { data: [EXISTING_INTAKE], error: null }
              : { data: null, error: null },
          ).then(res, rej),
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
vi.mock('@/lib/program-holder/application-copy', () => ({ copyApplicationToProgramHolders: async () => undefined }));
vi.mock('@/lib/enrollment/provision-account', () => ({ provisionAccount: async () => ({ userId: null, passwordSetupLink: null }) }));
vi.mock('@/lib/enrollment/paid-application', () => ({ verifyPaidApplication: async () => false, activatePaidApplication: async () => null }));
vi.mock('@/lib/programs/program-state', () => ({ getProgramEnrollmentState: async () => 'open' }));

import { POST } from '@/apps/marketing/app/api/applications/route';

function submit(body: Record<string, any>) {
  const req = new Request('https://www.elevateforhumanity.org/api/applications', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://www.elevateforhumanity.org' },
    body: JSON.stringify({
      firstName: 'Test', lastName: 'Applicant', email: 'applicant@example.com', phone: '3175550100',
      dateOfBirth: '1995-01-15', address: '1 Main St', city: 'Indianapolis', state: 'IN', zip: '46204',
      program: 'barber-apprenticeship', programSlug: 'barber-apprenticeship', applicationCertification: true,
      ...body,
    }),
  });
  return POST(req as any);
}

beforeEach(() => { insertedPayloads.length = 0; updatedPayloads.length = 0; });

describe('POST /api/applications — funded full application after a self-pay intake', () => {
  it('upgrades the existing row to the funded application instead of discarding it', async () => {
    const res = await submit({ applicationIntent: 'enrollment', fundingType: 'employer_sponsored', source: 'student-application' });
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.existing).toBe(true);
    expect(data.id).toBe('app-existing');
    expect(data.applicationStatus).toBe('pending_admin_review');
    // No second row is inserted; the intake row is updated in place.
    expect(insertedPayloads).toHaveLength(0);
    expect(updatedPayloads).toHaveLength(1);
    expect(updatedPayloads[0]).toMatchObject({
      funding_type: 'employer_sponsored',
      intake_stage: 'enrollment',
      status: 'pending_admin_review',
    });
    expect(updatedPayloads[0].metadata.full_application_submitted_at).toBeTruthy();
    // The next step follows the NEW funding — never self-pay payment setup.
    expect(data.nextStepUrl).toMatch(/^\/apply\/success/);
    expect(data.nextStepUrl).not.toContain('payment-setup');
  });

  it('routes a WorkOne-funded upgrade to pending_workone when WorkOne steps are outstanding', async () => {
    const res = await submit({
      applicationIntent: 'enrollment', fundingType: 'wioa', source: 'student-application',
      hasWorkOneReferral: 'no', workoneIntakeCompleted: 'not_started',
    });
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.applicationStatus).toBe('pending_workone');
    expect(updatedPayloads).toHaveLength(1);
    expect(updatedPayloads[0]).toMatchObject({ funding_type: 'wioa', status: 'pending_workone', intake_stage: 'enrollment' });
    expect(data.nextStepUrl).toMatch(/^\/apply\/pending-workone/);
  });
});
