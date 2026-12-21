// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Regression tests for the Dec 20, 2026 holder signing-loop fix
 * (diagnosis: holder-build-diagnosis-2026-12-17.md §1b / §4 Phase 1).
 *
 * Each test reproduces a mechanism that made a holder who had signed
 * read as unsigned forever:
 *  (a) duplicate program_holder_acknowledgements rows + a bare
 *      .maybeSingle() rights read swallowing the PostgREST error;
 *  (b) the acknowledgements POST 503ing on its duplicate existence
 *      check, so the holder could not re-sign her way out;
 *  (c) is covered in program-holder-mou-update-recovery.test.ts and
 *      the holder-context fallback in
 *      program-holder-context-resolution.test.ts.
 */

const SIGNED_AT = '2026-12-01T12:00:00Z';

/** A chainable supabase-query stub whose maybeSingle() reproduces
 *  PostgREST semantics: more than one matching row is an error UNLESS
 *  the query was limited first. */
function rowQuery(rows: Array<Record<string, unknown>>) {
  const filters: Array<[string, unknown]> = [];
  let limited = false;
  const query: any = {
    select: () => query,
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return query;
    },
    in: (column: string, values: unknown[]) => {
      filters.push([column, values]);
      return query;
    },
    order: () => query,
    limit: () => {
      limited = true;
      return query;
    },
    maybeSingle: async () => {
      const matching = rows.filter((row) =>
        filters.every(([column, value]) =>
          Array.isArray(value) ? value.includes(row[column]) : row[column] === value,
        ),
      );
      if (matching.length > 1 && !limited) {
        return {
          data: null,
          error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' },
        };
      }
      return { data: matching[0] ?? null, error: null };
    },
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data: rows, error: null }).then(resolve),
  };
  return query;
}

// ---------------------------------------------------------------- (a)
const statusState = vi.hoisted(() => ({ db: null as any }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => statusState.db,
}));
vi.mock('@/lib/auth/resolve-session', () => ({
  getVerifiedUser: async () => ({ user: { id: 'holder-user', email: 'holder@example.test' } }),
}));

import { getProgramHolderOnboardingStatus } from '@/lib/program-holder/onboarding-status';

describe('onboarding status with duplicate acknowledgement rows', () => {
  beforeEach(() => {
    const acknowledgements = [
      { id: 'ack-handbook', user_id: 'holder-user', document_type: 'handbook_signature_v1', acknowledged_at: SIGNED_AT },
      // Duplicate rights rows — the production state the missing unique
      // constraint allowed.
      { id: 'ack-rights-1', user_id: 'holder-user', document_type: 'rights', acknowledged_at: SIGNED_AT },
      { id: 'ack-rights-2', user_id: 'holder-user', document_type: 'rights', acknowledged_at: SIGNED_AT },
    ];
    statusState.db = {
      from: (table: string) => {
        if (table === 'profiles') {
          return rowQuery([{ id: 'holder-user', role: 'program_holder', program_holder_id: 'holder-1' }]);
        }
        if (table === 'program_holders') {
          return rowQuery([
            {
              id: 'holder-1',
              user_id: 'holder-user',
              status: 'approved',
              approved_at: SIGNED_AT,
              mou_type: null,
              // A mou_status outside the old allowlist, with the
              // holder's signature timestamp set: must still read signed.
              mou_status: 'pending_countersign',
              mou_holder_signed_at: SIGNED_AT,
              features: {},
            },
          ]);
        }
        if (table === 'program_holder_acknowledgements') return rowQuery(acknowledgements);
        return rowQuery([]);
      },
    };
  });

  it('(a) duplicate rights rows do not make rightsAcknowledged false forever', async () => {
    const status = await getProgramHolderOnboardingStatus('holder-user');
    expect(status.mouSigned).toBe(true);
    expect(status.handbookAcknowledged).toBe(true);
    expect(status.rightsAcknowledged).toBe(true);
    expect(status.nextStepRoute).not.toBe('/program-holder/rights-responsibilities');
  });

  it('(d) a non-null mou_holder_signed_at reads as signed whatever mou_status says', async () => {
    const status = await getProgramHolderOnboardingStatus('holder-user');
    expect(status.mouSigned).toBe(true);
    expect(status.mouSignedAt).toBe(SIGNED_AT);
  });
});

// ---------------------------------------------------------------- (b)
const ackState = vi.hoisted(() => ({
  insert: vi.fn(async (_payload: Record<string, unknown>) => ({ error: null as null | { code?: string } })),
  insertError: null as null | { code?: string },
  existingRows: [] as Array<Record<string, unknown>>,
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/lib/program-holder/onboarding-complete', () => ({
  checkAndSendOnboardingCompleteEmail: vi.fn(async () => undefined),
}));

const ackDb = {
  from: () => ({
    select: () => rowQuery(ackState.existingRows),
    insert: ackState.insert,
  }),
};
vi.mock('@/lib/auth/require-program-holder', () => ({
  requireProgramHolder: async () => ({
    mode: 'holder',
    user: { id: 'holder-user' },
    holderId: 'holder-1',
    profile: { full_name: 'Holder Signer' },
    db: ackDb,
  }),
}));

import { POST as acknowledgementsPOST } from '@/apps/lms/app/api/program-holder/acknowledgements/route';

const postAck = (body: Record<string, unknown>) =>
  acknowledgementsPOST(
    new Request('https://app.test/api/program-holder/acknowledgements', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    }),
  );

describe('acknowledgements POST with duplicate rows already present', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ackState.insertError = null;
    ackState.insert.mockImplementation(async () => ({ error: ackState.insertError }));
    ackState.existingRows = [
      { id: 'ack-rights-1', user_id: 'holder-user', document_type: 'rights', acknowledged_at: SIGNED_AT },
      { id: 'ack-rights-2', user_id: 'holder-user', document_type: 'rights', acknowledged_at: SIGNED_AT },
    ];
  });

  it('(b) does not 503 on the existence check when duplicates exist', async () => {
    const response = await postAck({ rights: true });
    expect(response.status).toBe(200);
    // The acknowledgement already exists; no duplicate insert.
    expect(ackState.insert).not.toHaveBeenCalled();
  });

  it('(b) a re-sign whose insert hits the unique constraint still succeeds', async () => {
    ackState.existingRows = [];
    ackState.insertError = { code: '23505' };
    const response = await postAck({ rights: true });
    expect(response.status).toBe(200);
    expect(ackState.insert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 'holder-user', document_type: 'rights', id: expect.any(String) }),
    );
  });

  it('(b) writes use a deterministic id per (user_id, document_type)', async () => {
    ackState.existingRows = [];
    await postAck({ rights: true });
    const firstId = (ackState.insert.mock.calls[0][0] as any).id;
    ackState.insert.mockClear();
    await postAck({ rights: true });
    const secondId = (ackState.insert.mock.calls[0][0] as any).id;
    expect(firstId).toBe(secondId);
  });
});
