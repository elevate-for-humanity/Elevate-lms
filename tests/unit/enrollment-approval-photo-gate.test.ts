import { beforeEach, expect, it, vi } from 'vitest';

// Owner policy (Dec 7, 2026): staff enrollment approval must not be
// refused solely because the photo ID / selfie requirement is
// unverified. Every other requirement must still be verified first.

const state = vi.hoisted(() => ({
  requirements: [] as Array<{ id: string; status: string; requirement_type: string }>,
  writes: [] as string[],
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'admin' } } }) },
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: { role: 'admin' } }) }),
      }),
    }),
  }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    from: (table: string) => {
      let writing = false;
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        update: () => { writing = true; return q; },
        maybeSingle: async () => ({
          data: {
            id: 'enrollment',
            user_id: 'learner',
            student_id: 'learner',
            eligibility_status: 'eligible',
            payment_status: 'paid',
            funding_source: null,
            funding_verified: false,
          },
          error: null,
        }),
        then: (resolve: (value: unknown) => unknown) => {
          if (writing) state.writes.push(table);
          return Promise.resolve({
            data: table === 'enrollment_requirements' ? state.requirements : null,
            error: null,
          }).then(resolve);
        },
      };
      return q;
    },
  }),
}));

vi.mock('@/lib/audit', () => ({ writeAdminAuditEvent: vi.fn(async () => {}) }));
vi.mock('@/lib/email/send-internal', () => ({ sendInternalEmail: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));
vi.mock('@/lib/config/platform-config', () => ({ PLATFORM_DEFAULTS: { orgName: 'QA' } }));

import { approveEnrollment } from '@/apps/admin/app/enrollments/actions';

const req = (requirement_type: string, status: string) => ({
  id: `req-${requirement_type}`,
  requirement_type,
  status,
});

beforeEach(() => {
  state.requirements = [];
  state.writes = [];
});

it('approves when ONLY the photo requirement is unverified', async () => {
  state.requirements = [
    req('government_id', 'pending'),
    req('ssn_card', 'verified'),
    req('hs_diploma_or_ged', 'verified'),
  ];
  await approveEnrollment('enrollment', 'learner');
  expect(state.writes).toEqual(['program_enrollments', 'profiles']);
});

it('approves when the photo is the ONLY requirement and it is outstanding', async () => {
  state.requirements = [req('government_id', 'pending')];
  await approveEnrollment('enrollment', 'learner');
  expect(state.writes).toEqual(['program_enrollments', 'profiles']);
});

it('still refuses approval when a NON-photo requirement is unverified', async () => {
  state.requirements = [
    req('government_id', 'verified'),
    req('ssn_card', 'pending'),
  ];
  await expect(approveEnrollment('enrollment', 'learner')).rejects.toThrow(
    'All enrollment requirements must be verified before approval',
  );
  expect(state.writes).toEqual([]);
});

it('still refuses approval when no checklist is configured at all', async () => {
  state.requirements = [];
  await expect(approveEnrollment('enrollment', 'learner')).rejects.toThrow(
    'All enrollment requirements must be verified before approval',
  );
  expect(state.writes).toEqual([]);
});
