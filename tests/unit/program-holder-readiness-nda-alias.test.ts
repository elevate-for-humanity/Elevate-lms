import { describe, expect, it } from 'vitest';
import { getProgramHolderPaymentReadiness } from '@/lib/program-holder/onboarding-readiness';
import media from '@/lib/program-holder/onboarding-media.json';

// A chainable stub for the Supabase query builder: every filter returns the
// same query, awaiting it resolves the list result, and maybeSingle()
// resolves the single-row result.
function fakeQuery(listResult: unknown, singleResult: unknown = { data: null, error: null }) {
  const query: any = {
    select: () => query,
    eq: () => query,
    in: () => query,
    is: () => query,
    order: () => query,
    limit: () => query,
    maybeSingle: async () => singleResult,
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(listResult).then(resolve, reject),
  };
  return query;
}

const approvedDoc = (document_type: string) => ({ document_type, status: 'approved', approved: true });

function fakeDb(acknowledgementTypes: string[]) {
  const holder = {
    user_id: 'holder-user',
    mou_signed: true,
    mou_holder_signed_at: '2026-11-12T12:00:00Z',
    mou_status: 'signed',
    mou_type: 'barber',
    features: {},
  };
  const tables: Record<string, unknown> = {
    program_holder_acknowledgements: {
      data: acknowledgementTypes.map((document_type) => ({ document_type })),
      error: null,
    },
    program_holder_documents: {
      data: [
        approvedDoc('government_id'),
        approvedDoc('business_registration'),
        approvedDoc('insurance'),
        approvedDoc('w9'),
        approvedDoc('training_plan'),
        approvedDoc('company_logo'),
      ],
      error: null,
    },
    program_enrollments: { data: [], error: null },
    program_holder_programs: { data: [], error: null },
    image_release_consents: { data: null, error: null },
    program_holder_payouts: { data: null, error: null },
  };
  return {
    from: (table: string) =>
      table === 'program_holders'
        ? fakeQuery({ data: null, error: null }, { data: holder, error: null })
        : fakeQuery(tables[table] ?? { data: [], error: null }),
  };
}

const completeTypes = ['handbook_signature_v1', 'rights', 'non_compete', media.version];

describe('program holder payment readiness NDA acknowledgement types', () => {
  it.each(['nda', 'non_disclosure', 'confidentiality'])(
    'accepts a %s acknowledgement row as the signed confidentiality agreement, matching Compliance',
    async (ndaType) => {
      const readiness = await getProgramHolderPaymentReadiness(
        fakeDb([...completeTypes, ndaType]) as any,
        'holder-1',
      );
      expect(readiness.missing).not.toContain('Confidentiality acknowledgement');
      expect(readiness.ready).toBe(true);
    },
  );

  it('still reports the confidentiality acknowledgement missing when no accepted type is recorded', async () => {
    const readiness = await getProgramHolderPaymentReadiness(
      fakeDb(completeTypes) as any,
      'holder-1',
    );
    expect(readiness.missing).toContain('Confidentiality acknowledgement');
    expect(readiness.ready).toBe(false);
  });
});
