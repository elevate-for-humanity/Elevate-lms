import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import ReviewApplicationPage from '@/apps/admin/app/applications/review/[id]/page';
import { loadStaleAdmissionsReminderRecipients, staleAdmissionsReminderRecipients } from '@/lib/admissions/stale-lead';

const stubs = vi.hoisted(() => ({
  role: 'staff',
  application: { id: '12345678-1234-4234-8234-123456789012', status: 'approved' },
  result: { data: { stage: 'converted', status: 'won', enrollment_id: 'enrollment-1' }, error: null } as { data: object | null; error: unknown },
  crmEq: vi.fn(),
  scopedClient: vi.fn(),
}));
vi.mock('@/lib/auth/require-role', () => ({ requireRole: async () => ({ effectiveRoles: [stubs.role] }) }));
vi.mock('@/lib/admin/authorized-data-client', () => ({ getAuthorizedAdminDataClient: stubs.scopedClient }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: stubs.application, error: null }) }) }) }),
}) }));
vi.mock('@/lib/programs/resolve', () => ({ resolveProgram: async () => null }));
vi.mock('@/components/ui/Breadcrumbs', () => ({ Breadcrumbs: () => null }));
vi.mock('@/apps/admin/app/applications/review/[id]/ApplicationActions', () => ({ default: () => null }));
vi.mock('@/apps/admin/app/applications/review/[id]/EditApplicationForm', () => ({ default: () => null }));

beforeEach(() => {
  stubs.role = 'staff';
  stubs.result = { data: { stage: 'converted', status: 'won', enrollment_id: 'enrollment-1' }, error: null };
  stubs.crmEq.mockReset().mockReturnValue({ maybeSingle: async () => stubs.result });
  stubs.scopedClient.mockReset().mockResolvedValue({ from: (table: string) => {
    expect(table).toBe('crm_leads');
    return { select: () => ({ eq: stubs.crmEq }) };
  } });
});
async function renderApplication() {
  return renderToStaticMarkup(await ReviewApplicationPage({ params: Promise.resolve({ id: stubs.application.id }) }));
}
it('renders the outcome and enrollment through the authorized, exact application link', async () => {
  const html = await renderApplication();
  expect(stubs.crmEq).toHaveBeenCalledWith('application_id', stubs.application.id);
  expect(html).toContain('converted');
  expect(html).toContain('won');
  expect(html).toContain('/enrollments/enrollment-1');
});
it('preserves a failed or ambiguous CRM read as unavailable', async () => {
  stubs.result = { data: null, error: { message: 'ambiguous or unavailable' } };
  expect(await renderApplication()).toContain('linked admissions CRM record is unavailable');
});
it('does not expose the admissions CRM to an application viewer outside the staff roles', async () => {
  stubs.role = 'instructor';
  expect(await renderApplication()).not.toContain('Admissions CRM');
  expect(stubs.scopedClient).not.toHaveBeenCalled();
});
it('targets verified profile links for overdue reminders only', () => {
  const old = { created_at: '2026-01-01', stage: 'application_received', status: 'in_progress' };
  const recipients = staleAdmissionsReminderRecipients([
    { ...old, profile_id: 'existing-profile' }, { ...old, profile_id: 'existing-profile' }, old,
    { ...old, profile_id: 'recent', created_at: '2026-12-01' },
    { ...old, profile_id: 'contacted', last_contact_at: '2026-12-01' },
    { ...old, profile_id: 'converted', stage: 'converted' }, { ...old, profile_id: 'won', status: 'won' },
  ], Date.parse('2026-11-29'));
  expect(recipients).toEqual(['existing-profile']);
});

it('includes overdue linked profiles past the first page, once per person', async () => {
  const cutoff = Date.parse('2026-11-29');
  const lead = { stage: 'new', status: 'open', last_contact_at: null, created_at: '2026-01-01' };
  const rows = Array.from({ length: 501 }, (_, index) => ({
    ...lead, id: String(index).padStart(4, '0'), profile_id: index < 500 ? 'first-profile' : 'older-profile',
  }));
  const cursors: string[] = [];
  const db = {
    from(table: string) {
      expect(table).toBe('crm_leads');
      let after = '';
      const query = {
        select: () => query,
        not: (col: string, op: string, v: unknown) => { expect([col, op, v]).toEqual(['profile_id', 'is', null]); return query; },
        or: (filter: string) => { expect(filter).toContain('last_contact_at.lte.2026-11-29'); return query; },
        order: (key: string) => { expect(key).toBe('id'); return query; },
        limit: () => query,
        gt: (key: string, id: string) => { expect(key).toBe('id'); after = id; cursors.push(id); return query; },
        then: (resolve: (v: unknown) => void) => resolve({ data: rows.filter(r => r.id > after).slice(0, 500), error: null }),
      };
      return query;
    },
  };
  const recipients = await loadStaleAdmissionsReminderRecipients(db as unknown as Parameters<typeof loadStaleAdmissionsReminderRecipients>[0], cutoff);
  expect(recipients).toEqual(['first-profile', 'older-profile']);
  expect(cursors).toEqual(['0499']);
});
