// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const state = vi.hoisted(() => ({
  from: vi.fn(),
  save: vi.fn(),
  guard: vi.fn(),
  holderWrite: vi.fn(),
  notification: vi.fn(),
}));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({ from: state.from }) }));
vi.mock('@/lib/admin/guards', () => ({
  apiRequireRoles: async () => ({ id: 'admin', email: 'admin@example.test' }),
}));
vi.mock('@/lib/email/sendgrid', () => ({ sendEmail: state.notification }));
vi.mock('@/lib/integrations/quickbooks-program-holder-contractor', () => ({
  ensureProgramHolderQuickBooksContractor: vi.fn(),
}));
vi.mock('@/lib/auth/require-program-holder', () => ({ requireProgramHolder: state.guard }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/program-holder/document-review', () => ({
  getUploadedW9Status: async () => 'missing',
}));
vi.mock('@/lib/program-holder/payout-account', () => ({
  getProgramHolderPayoutAccount: async () => ({ provider: 'quickbooks' }),
  saveProgramHolderPayPalRecipient: state.save,
  configureProgramHolderPayoutAccount: state.save,
  payoutProviderUrl: vi.fn(),
}));
vi.mock('@/lib/program-holder/onboarding-readiness', () => ({
  getProgramHolderPaymentReadiness: async () => ({ ready: false, missing: ['MOU'] }),
}));
import { POST as approve } from '@/apps/admin/app/api/program-holder/applications/[id]/approve/route';
import { GET, POST } from '@/apps/lms/app/api/program-holder/payouts/route';
beforeEach(() => vi.clearAllMocks());

it.each([
  [
    'user lookup failed',
    { data: null, error: { message: 'offline' } },
    { data: [], error: null },
    503,
  ],
  [
    'email lookup failed',
    { data: [], error: null },
    { data: null, error: { message: 'offline' } },
    503,
  ],
  ['multiple account matches', { data: [{ id: 'a' }, { id: 'b' }] }, { data: [] }, 409],
  ['multiple email matches', { data: [] }, { data: [{ id: 'a' }, { id: 'b' }] }, 409],
  ['conflicting account and email', { data: [{ id: 'a' }] }, { data: [{ id: 'b' }] }, 409],
  ['email belongs to another user', { data: [] }, { data: [{ id: 'a', user_id: 'another' }] }, 409],
])('stops holder writes on %s', async (_reason, users, emails, status) => {
  state.from.mockImplementation((table: string) => {
    let match = '';
    const q: any = {
      select: () => q,
      eq: (col: string) => {
        match = col;
        return q;
      },
      limit: (n: number) => {
        expect(n).toBe(2);
        return q;
      },
      maybeSingle: () => q,
      insert: state.holderWrite,
      update: state.holderWrite,
      then: (done: any) =>
        Promise.resolve(
          table === 'program_holders'
            ? match === 'user_id'
              ? users
              : emails
            : {
                data:
                  table === 'profiles'
                    ? { id: 'user', role: 'program_holder' }
                    : table === 'program_holder_applications'
                      ? {
                          id: 'app',
                          email: 'holder@example.test',
                          status: 'pending',
                          organization_name: 'Example',
                          data: {},
                        }
                      : null,
                error: null,
              },
        ).then(done),
    };
    return q;
  });
  const response = await approve(
    new NextRequest('https://example.test/api/approve', { method: 'POST' }),
    { params: Promise.resolve({ id: 'app' }) },
  );
  expect(response.status).toBe(status);
  expect(state.holderWrite).not.toHaveBeenCalled();
  expect(state.notification).not.toHaveBeenCalled();
});

it('allows pending holders to view payout readiness and denies a pending PayPal update before mutation', async () => {
  state.guard.mockImplementation(async ({ allowPendingApproval }) =>
    allowPendingApproval
      ? { mode: 'holder', db: {}, user: { id: 'user' }, holderId: 'holder' }
      : { mode: 'preview' },
  );
  const response = await GET();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ onboardingReady: false });
  const denied = await POST(
    new NextRequest('https://example.test/api/payouts', {
      method: 'POST',
      body: JSON.stringify({ action: 'save_paypal', confirm: true, email: 'pending@example.test' }),
    }),
  );
  expect(denied.status).toBe(403);
  expect(state.guard.mock.calls.map(([options]) => options.allowPendingApproval)).toEqual([
    true,
    false,
  ]);
  expect(state.save).not.toHaveBeenCalled();
});
