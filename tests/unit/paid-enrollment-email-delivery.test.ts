// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@/lib/supabase';

const state = vi.hoisted(() => ({ provision: vi.fn(), adminEmail: vi.fn() }));
vi.mock('@/lib/enrollment/provision-account', () => ({ provisionAccount: state.provision }));
vi.mock('@/lib/email/sendgrid', () => ({ sendEmail: state.adminEmail }));
vi.mock('@/lib/enrollment/ensure-digital-binder', () => ({ ensureDigitalBinder: async () => ({ binderId: 'binder' }) }));
vi.mock('@/lib/portal/router', () => ({ cachePortalTypeForEnrollment: async () => {} }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { runBarberPostPayment } from '@/lib/enrollment/barber-post-payment';
import { runCosmetologyPostPayment } from '@/lib/enrollment/cosmetology-post-payment';

function fixture(enrollmentId: string | null = 'enrollment', stampFailure = false) {
  const app = {
    id: 'application', email: 'learner@example.test', first_name: 'Test', last_name: 'Learner',
    phone: null, status: 'approved', enrollment_id: enrollmentId, user_id: 'learner', onboarding_sent_at: null as string | null,
  };
  const stamps: unknown[] = [];
  const db = {
    from(table: string) {
      let stamp: Record<string, unknown> | null = null;
      const query: any = {
        select() { return query; }, eq() { return query; },
        insert() { return query; },
        update(value: Record<string, unknown>) {
          if (table === 'applications' && value.onboarding_sent_at) stamp = value;
          return query;
        },
        async maybeSingle() {
          return { error: null, data: table === 'applications' ? { ...app }
            : table === 'profiles' ? { id: 'learner' }
            : table === 'program_enrollments' ? { user_id: 'learner' } : null };
        },
        then(resolve: any, reject: any) {
          if (stamp) {
            stamps.push(stamp);
            if (!stampFailure) app.onboarding_sent_at = String(stamp.onboarding_sent_at);
          }
          return Promise.resolve({ error: stamp && stampFailure ? { message: 'fixture storage unavailable' } : null }).then(resolve, reject);
        },
      };
      return query;
    },
  } as unknown as SupabaseClient;
  return { app, stamps, input: { db, applicationId: 'application', stripeSessionId: 'verified-payment', amountPaidCents: 498000 } };
}

beforeEach(() => {
  vi.clearAllMocks();
  state.provision.mockResolvedValue({ userId: 'learner', isNewUser: false, emailSent: true });
  state.adminEmail.mockResolvedValue({ success: true });
});

describe.each([
  ['barber', runBarberPostPayment], ['cosmetology', runCosmetologyPostPayment],
] as const)('%s paid-enrollment welcome delivery', (_name, run) => {
  it.each(['rejected', 'throws'])('does not stamp %s delivery and can retry an already linked enrollment once', async failure => {
    const { app, stamps, input } = fixture();
    if (failure === 'throws') state.provision.mockRejectedValueOnce(new Error('fixture provider unavailable'));
    else state.provision.mockResolvedValueOnce({ userId: 'learner', isNewUser: false, emailSent: false });

    const failed = await run(input);
    expect(failed.steps.student_email).toBe('failed');
    expect(stamps).toHaveLength(0);
    expect(app.onboarding_sent_at).toBeNull();
    expect(state.adminEmail.mock.calls[0][0].html).toContain('Welcome email needs attention');

    const retried = await run(input);
    expect(retried.steps.student_email).toBe('ok');
    expect(stamps).toHaveLength(1);
    expect(app.onboarding_sent_at).not.toBeNull();
    const acceptedCalls = state.provision.mock.calls.length;
    expect((await run(input)).steps.student_email).toBe('skipped');
    expect(state.provision).toHaveBeenCalledTimes(acceptedCalls);
    expect(stamps).toHaveLength(1);
  });

  it('does not announce completed enrollment when no enrollment was created', async () => {
    const { stamps, input } = fixture(null);
    expect((await run(input)).steps.student_email).toBe('skipped');
    expect(state.provision).not.toHaveBeenCalled();
    expect(stamps).toHaveLength(0);
  });

  it('distinguishes accepted email from a failed delivery-record write', async () => {
    const { input } = fixture('enrollment', true);
    const result = await run(input);
    expect(result.steps.student_email).toBe('ok');
    expect(result.steps.onboarding_record).toBe('failed');
  });
});
