import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({
  ownerFilter: vi.fn(),
  scheduleIds: vi.fn(),
  clientScheduleRead: vi.fn(),
}));

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));

vi.mock('@/lib/auth/require-role', () => ({
  requireRole: async () => ({ user: { id: 'signed-in-learner' } }),
}));
vi.mock('@/lib/learner/workspace', () => ({
  loadLearnerWorkspace: async () => ({ warnings: [], agreements: [], requirements: [] }),
}));
vi.mock('@/lib/billing/learner-billing-requirement', () => ({
  loadLearnerBillingRequirement: async () => ({ required: true }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from(table: string) {
      if (table !== 'billing_migration_authorizations') {
        calls.clientScheduleRead(table);
        throw new Error('Direct learner access to billing schedules is denied.');
      }
      return {
        select: () => ({
          eq: (column: string, owner: string) => {
            calls.ownerFilter(column, owner);
            return { in: () => ({ order: async () => ({ data: [{
              id: 'owned-release', billing_schedule_id: 'owned-schedule',
              product_name: 'Tuition', amount_cents: 8423, cadence: 'weekly',
              status: 'approved', document_name: 'signed-release.pdf',
            }] }) }) };
          },
        }),
      };
    },
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    from: (table: string) => ({
      select: () => ({
        eq: (column: string, id: string) => ({
          maybeSingle: async () => {
            expect([table, column, id]).toEqual(['profiles', 'id', 'signed-in-learner']);
            return { data: { role: 'learner', is_active: true, suspended: false } };
          },
        }),
        in: async (column: string, ids: string[]) => {
          calls.scheduleIds(table, column, ids);
          return { data: [{
            id: 'owned-schedule', provider_status: 'approval_pending',
            provider_approval_url: 'https://www.paypal.com/checkoutnow?token=test-agreement',
          }] };
        },
      }),
    }),
  }),
}));

import LearnerDocumentsPage from '@/apps/lms/app/lms/(app)/documents/page';

describe('learner release payment-link access', () => {
  it('shows the owned PayPal approval link while direct schedule access remains denied', async () => {
    const html = renderToStaticMarkup(await LearnerDocumentsPage());
    expect(html).toContain('Approve automatic payments in PayPal');
    expect(html).toContain('https://www.paypal.com/checkoutnow?token=test-agreement');
    expect(calls.ownerFilter).toHaveBeenCalledWith('user_id', 'signed-in-learner');
    expect(calls.scheduleIds).toHaveBeenCalledWith('billing_schedules', 'id', ['owned-schedule']);
    expect(calls.clientScheduleRead).not.toHaveBeenCalled();
  });
});
