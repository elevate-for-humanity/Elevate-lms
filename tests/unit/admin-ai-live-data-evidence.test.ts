import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const state = vi.hoisted(() => ({ failed: '', chat: vi.fn(), tables: [] as string[], crm: [] as any[], staged: vi.fn(), quotaReached: false, usageEvents: [] as unknown[] }));
vi.mock('@/lib/admin/guards', () => ({ apiRequireAdmin: async () => ({ id: 'admin', error: null }) }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/secrets', () => ({ getDecryptedPlatformSecret: async () => undefined }));
vi.mock('@/lib/ellie/actions', () => ({ ELLIE_ACTION_REGISTRY: {} }));
vi.mock('@/lib/ai/ai-service', () => ({ aiChat: state.chat }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({ from: (table: string) => {
  state.tables.push(table);
  const q: any = { select: () => q, insert: (row: unknown) => { if (table === 'ellie_pending_actions') state.staged(row); if (table === 'internal_usage_events') state.usageEvents.push(row); return q; }, single: async () => ({ data: { id: 'staged' } }), maybeSingle: async () => ({ data: table === 'internal_usage_limits' && state.quotaReached ? { daily_call_cap: 1, daily_cost_cap_micros: 1000 } : null, error: null }), not: () => q, eq: () => q, neq: () => q, in: () => q, is: () => q, or: () => q, gt: () => q, gte: () => q, order: () => q, limit: () => q,
    then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve({ count: 0, error: state.failed === table ? { message: 'Unavailable' } : null, data: table === 'internal_usage_events' && state.quotaReached ? [{ cost_micros: 0 }] : table === 'crm_leads' ? state.crm : table === 'employers' ? [{ company_name: 'Verified Business', contact_name: 'Contact', email: 'office@example.invalid', status: 'active' }] : [] }).then(resolve, reject),
  }; return q;
} }) }));
import { POST } from '@/apps/admin/app/api/admin/ai-assistant/route';
const request = (message: string) => new NextRequest('https://admin.example.test/api/admin/ai-assistant', { method: 'POST', body: JSON.stringify({ message }) });
beforeEach(() => { state.failed = ''; state.quotaReached = false; state.usageEvents = []; state.tables = []; state.crm = []; state.staged.mockClear(); state.chat.mockReset(); state.chat.mockResolvedValue({ content: 'Reviewed the available records.' }); });
it('marks failed live reads unavailable instead of feeding false zero counts to the assistant', async () => {
  state.failed = 'applications';
  expect((await POST(request('overview'))).status).toBe(200);
  const prompt = state.chat.mock.calls[0][0].messages[0].content;
  expect(prompt).toContain('Pending review: unavailable');
  expect(prompt).toContain('Total applications: unavailable');
});
it('uses the connected employer records for employer lookups', async () => {
  expect((await POST(request('employers'))).status).toBe(200);
  expect(state.tables).not.toContain('employer_profiles');
  expect(state.chat.mock.calls[0][0].messages[0].content).toContain('Verified Business');
});

it('stages the complete admissions audience without putting recipient IDs in the model prompt', async () => {
  state.crm = Array.from({ length: 150 }, (_, index) => ({ id: 'lead-' + index, profile_id: 'profile-' + index,
    stage: 'new', status: 'open', created_at: '2025-01-01', email: 'fixture@example.invalid' }));
  state.chat.mockResolvedValue({ content: 'Ready for confirmation. ACTION:{"type":"send_reminder","audience":"overdue_admissions","params":{"userIds":["invented"],"message":"Applications close on Friday."}}' });
  const result = await (await POST(request('Remind overdue CRM leads'))).json();
  expect(state.chat.mock.calls[0][0].messages[0].content).not.toContain('profile-149');
  expect(result.action.targetCount).toBe(150);
  expect(state.staged.mock.calls[0][0]).toMatchObject({ target_ids: state.crm.map(row => row.profile_id), params: { message: 'Applications close on Friday.' }, status: 'pending' });
});


it('records a quota refusal and never invokes the model or loads live records', async () => {
  state.quotaReached = true;
  const response = await POST(request('overview'));
  expect(response.status).toBe(429);
  expect(await response.json()).toMatchObject({ code: 'quota_exceeded' });
  expect(state.usageEvents).toContainEqual(expect.objectContaining({ actor_id: 'admin', decision: 'quota_exceeded', work_object_id: 'admin-ai-assistant' }));
  expect(state.chat).not.toHaveBeenCalled();
  expect(state.tables).not.toContain('applications');
});
