import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  signedIn: true,
  recordResult: { success: true, id: 'acc-1', alreadyExists: false } as Record<string, unknown>,
  recordCalls: [] as Array<Record<string, unknown>>,
  acceptanceRows: [] as Array<Record<string, unknown>>,
}));

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: {
          user: state.signedIn
            ? { id: 'user-1', email: 'learner@example.com' }
            : null,
        },
      }),
    },
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    from: (table: string) => {
      if (table === 'profiles') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { role: 'student', full_name: 'Test Learner' },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'license_agreement_acceptances') {
        const filters: Array<(r: Record<string, unknown>) => boolean> = [];
        const b: any = {
          eq(col: string, val: unknown) {
            filters.push((r) => r[col] === val);
            return b;
          },
          order() {
            return b;
          },
          then(resolve: (v: unknown) => void) {
            return resolve({
              data: state.acceptanceRows.filter((r) => filters.every((f) => f(r))),
              error: null,
            });
          },
        };
        return { select: () => b };
      }
      throw new Error(`unexpected table ${table}`);
    },
  }),
}));
vi.mock('@/lib/legal/recordAgreementAcceptance', () => ({
  recordAgreementAcceptance: async (params: Record<string, unknown>) => {
    state.recordCalls.push(params);
    return state.recordResult;
  },
  extractRequestMetadata: () => ({ ipAddress: '127.0.0.1', userAgent: 'vitest' }),
}));

import { GET, POST } from '@/apps/marketing/app/api/compliance/record/route';

const post = (body: Record<string, unknown>) =>
  POST(
    new NextRequest('http://localhost/api/compliance/record', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

const signBody = {
  action: 'agreement_acceptance',
  agreementType: 'enrollment',
  documentVersion: '2025.1',
  signerName: 'Test Learner',
  signerEmail: 'learner@example.com',
  signatureMethod: 'drawn',
  signatureData: 'data:image/png;base64,AAAA',
  acceptanceContext: 'learner-onboarding',
};

beforeEach(() => {
  state.signedIn = true;
  state.recordResult = { success: true, id: 'acc-1', alreadyExists: false };
  state.recordCalls = [];
  state.acceptanceRows = [];
});

describe('POST /api/compliance/record', () => {
  it('records an enrollment agreement acceptance and returns its id', async () => {
    const res = await post(signBody);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ success: true, acceptanceId: 'acc-1' });
    expect(state.recordCalls).toHaveLength(1);
    expect(state.recordCalls[0]).toMatchObject({
      userId: 'user-1',
      agreementType: 'enrollment',
      documentVersion: '2025.1',
      signerEmail: 'learner@example.com',
      signatureMethod: 'drawn',
      context: 'learner-onboarding',
    });
  });

  it('is idempotent on retry: an existing acceptance still returns success', async () => {
    state.recordResult = { success: true, id: 'acc-1', alreadyExists: true };
    const res = await post(signBody);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ success: true, acceptanceId: 'acc-1', alreadyExists: true });
  });

  it("returns the recorder's specific error, not a swallowed generic message", async () => {
    state.recordResult = {
      success: false,
      error: 'Signer email (other@example.com) must match authenticated user email (learner@example.com)',
    };
    const res = await post({ ...signBody, signerEmail: 'other@example.com' });
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error).toBe(
      'Signer email (other@example.com) must match authenticated user email (learner@example.com)',
    );
    expect(body.error).not.toBe('Failed to record agreement');
  });

  it('rejects an unsupported agreement type with a specific error', async () => {
    const res = await post({ ...signBody, agreementType: 'not_a_real_type' });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain('Unsupported agreement type');
    expect(state.recordCalls).toHaveLength(0);
  });

  it('records a handbook acknowledgment', async () => {
    const res = await post({ action: 'handbook_acknowledgment', handbookVersion: '2025.1' });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(state.recordCalls[0]).toMatchObject({
      agreementType: 'handbook',
      documentVersion: '2025.1',
      signatureMethod: 'checkbox',
    });
  });

  it('rejects an unknown action', async () => {
    const res = await post({ action: 'something_else' });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain('Unsupported action');
  });

  it('requires authentication', async () => {
    state.signedIn = false;
    const res = await post(signBody);
    expect(res.status).toBe(401);
    expect(state.recordCalls).toHaveLength(0);
  });
});

describe('GET /api/compliance/record', () => {
  it('returns the signed agreements for ?type=agreements', async () => {
    state.acceptanceRows = [
      { id: 'acc-1', agreement_type: 'enrollment', document_version: '2025.1', user_id: 'user-1' },
      { id: 'acc-2', agreement_type: 'handbook', document_version: '2025.1', user_id: 'user-1' },
    ];
    const res = await GET(
      new NextRequest('http://localhost/api/compliance/record?type=agreements'),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toHaveLength(2);
  });

  it('returns only handbook rows for ?type=handbook', async () => {
    state.acceptanceRows = [
      { id: 'acc-1', agreement_type: 'enrollment', document_version: '2025.1', user_id: 'user-1' },
      { id: 'acc-2', agreement_type: 'handbook', document_version: '2025.1', user_id: 'user-1' },
    ];
    const res = await GET(
      new NextRequest('http://localhost/api/compliance/record?type=handbook'),
    );
    const body = await res.json();
    expect(body.data).toHaveLength(1);
    expect(body.data[0].agreement_type).toBe('handbook');
  });
});
