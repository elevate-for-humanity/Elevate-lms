// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Regression test (c) for the Dec 20, 2026 holder signing-loop fix
 * (diagnosis §1b root cause 2): signAgreement's holder-row update is
 * guarded by .eq('updated_at', ...). A concurrent write between the
 * read and the update makes it match 0 rows — the acceptance receipt
 * was recorded but program_holders.mou_holder_signed_at stayed unset,
 * so the holder read unsigned forever. The action must re-read and
 * retry once, and surface a real error if the retry also fails.
 */
const state = vi.hoisted(() => ({
  holder: null as any,
  saved: null as any,
  updateAttempts: 0,
  failAllUpdates: false,
  record: vi.fn(),
  notify: vi.fn(),
}));

const db = {
  from(table: string) {
    let changes: any;
    const query: any = {
      select: () => query,
      eq: () => query,
      is: () => query,
      update: (value: unknown) => {
        changes = value;
        return query;
      },
      maybeSingle: async () => {
        if (table === 'profiles') {
          return { data: { role: 'program_holder', full_name: 'Holder Signer' }, error: null };
        }
        if (changes) {
          state.updateAttempts += 1;
          if (state.failAllUpdates || state.updateAttempts === 1) {
            // The concurrent write wins: this guarded update matches
            // 0 rows and the row's updated_at moves on.
            state.holder = { ...state.holder, updated_at: 'version-two' };
            return { data: null, error: null };
          }
          state.saved = changes;
          state.holder = { ...state.holder, ...changes };
          return { data: { id: 'holder' }, error: null };
        }
        return { data: state.holder, error: null };
      },
    };
    return query;
  },
};
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => db }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => db }));
vi.mock('@/lib/auth/resolve-session', () => ({
  getVerifiedUser: async () => ({ user: { id: 'user', email: 'signer@example.test' } }),
}));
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
  issueInstructorCurriculumLicense: vi.fn(),
  canSignInstructorCurriculumLicense: vi.fn(async () => false),
  logInstructorLicenseEvent: vi.fn(async () => undefined),
}));
vi.mock('@/lib/legal/instructorCurriculumAgreementPublication', () => ({
  getApprovedInstructorCurriculumAgreement: vi.fn(async () => null),
}));
import { signAgreement } from '@/apps/marketing/app/actions/sign-agreement';

const input = {
  agreementType: 'program_holder_mou',
  agreementVersion: '3.0-holder',
  method: 'typed' as const,
  typedName: 'Holder Signer',
};

describe('signAgreement holder-row update recovery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.saved = null;
    state.updateAttempts = 0;
    state.failAllUpdates = false;
    state.holder = {
      id: 'holder',
      user_id: 'user',
      status: 'approved',
      approved_at: '2026-12-01T12:00:00Z',
      updated_at: 'version-one',
      features: {},
    };
    state.record.mockResolvedValue({ success: true, id: 'receipt' });
  });

  it('retries once on a 0-row guarded update and sets mou_holder_signed_at', async () => {
    const result = await signAgreement(input);
    expect(result.success).toBe(true);
    expect(state.updateAttempts).toBe(2);
    expect(state.saved).toMatchObject({
      mou_signed: true,
      mou_status: 'signed',
      mou_holder_signed_at: expect.any(String),
    });
  });

  it('surfaces a real error when the retry also matches 0 rows', async () => {
    state.failAllUpdates = true;
    const result = await signAgreement(input);
    expect(result.success).toBe(false);
    expect(result.error).not.toContain('Reload the agreement to finish');
    expect(state.saved).toBeNull();
  });
});
