// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({
  holder: {} as any,
  saved: null as any,
  record: vi.fn(),
  notify: vi.fn(),
  guards: [] as any[],
}));
const db = {
  from(table: string) {
    let changes: any;
    const query: any = {
      select: () => query,
      eq: (...args: unknown[]) => {
        if (changes) state.guards.push(args);
        return query;
      },
      is: (...args: unknown[]) => {
        state.guards.push(args);
        return query;
      },
      update: (value: unknown) => {
        changes = value;
        return query;
      },
      maybeSingle: async () => {
        if (changes) {
          state.saved = changes;
          state.holder = { ...state.holder, ...changes };
        }
        return {
          data: table === 'profiles' ? { role: 'program_holder' } : state.holder,
          error: null,
        };
      },
    };
    return query;
  },
};
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    ...db,
    auth: {
      getUser: async () => ({ data: { user: { id: 'user', email: 'signer@example.test' } } }),
    },
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => db }));
vi.mock('@/lib/auth/require-program-holder', () => ({
  requireProgramHolder: async () => ({
    mode: 'holder',
    user: { id: 'user' },
    holderId: 'holder',
    db,
  }),
}));
vi.mock('@/lib/legal/recordAgreementAcceptance', () => ({
  recordAgreementAcceptance: state.record,
}));
vi.mock('@/lib/program-holder/onboarding-complete', () => ({
  checkAndSendOnboardingCompleteEmail: state.notify,
}));
vi.mock('@/lib/legal/instructorCurriculumLicense', () => ({
  INSTRUCTOR_CURRICULUM_IP_AGREEMENT_TYPE: 'instructor_curriculum_ip',
}));
vi.mock('@/lib/legal/instructorCurriculumAgreementPublication', () => ({
  getApprovedInstructorCurriculumAgreement: vi.fn(),
}));
import { signAgreement } from '@/apps/marketing/app/actions/sign-agreement';

const input = {
  agreementType: 'program_holder_mou',
  agreementVersion: '3.0-holder',
  method: 'typed' as const,
  typedName: 'Example Signer',
};
beforeEach(() => {
  vi.clearAllMocks();
  state.saved = null;
  state.guards = [];
  state.holder = {
    id: 'holder',
    user_id: 'user',
    status: 'approved',
    approved_at: '2026-12-01',
    updated_at: 'version-one',
    features: { retain: true },
  };
  state.record.mockResolvedValue({ success: true, id: 'receipt' });
});
it('binds the validated signer and receipt to the selected holder and preserves it on a repeat', async () => {
  expect((await signAgreement(input)).success).toBe(true);
  expect(state.record.mock.calls[0][0].supabase).toBe(db);
  expect(state.saved.features).toMatchObject({
    retain: true,
    program_holder_mou_receipt: { acceptance_id: 'receipt', version: '3.0-holder' },
  });
  expect(state.saved).toMatchObject({ mou_holder_name: 'Example Signer', mou_status: 'signed' });
  expect(state.guards).toEqual(
    expect.arrayContaining([
      ['user_id', 'user'],
      ['updated_at', 'version-one'],
    ]),
  );
  const timestamp = state.saved.mou_holder_signed_at;
  state.saved = null;
  expect(await signAgreement(input)).toMatchObject({
    success: true,
    alreadyExists: true,
    timestamp,
  });
  expect(state.saved).toBeNull();
});
it('rejects an alternate holder version before issuing a receipt', async () => {
  expect((await signAgreement({ ...input, agreementVersion: '3.0-other' })).success).toBe(false);
  expect(state.record).not.toHaveBeenCalled();
  expect(state.saved).toBeNull();
});
it('requires an intentional signature and retains completed holder evidence', async () => {
  expect((await signAgreement({ ...input, method: 'checkbox' })).success).toBe(false);
  state.holder.mou_status = 'fully_executed';
  expect((await signAgreement(input)).success).toBe(false);
  expect(state.saved).toBeNull();
});

it('retains a legacy general signing date when an approved holder signs again', async () => {
  state.holder.mou_signed = true;
  state.holder.mou_signed_at = '2026-09-01T12:00:00Z';
  state.holder.mou_status = 'signed';
  expect((await signAgreement(input)).success).toBe(true);
  expect(state.saved.features.historical_mou_record).toEqual({
    signed: true,
    signed_at: '2026-09-01T12:00:00Z',
    status: 'signed',
  });
  expect(state.saved.mou_holder_signed_at).toEqual(
    state.saved.features.program_holder_mou_receipt.signed_at,
  );
});
