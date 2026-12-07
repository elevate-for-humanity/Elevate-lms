import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { POST } from '@/apps/admin/app/api/admin/ai-assistant/approve/route';

const client = vi.hoisted(() => vi.fn());
vi.mock('@/lib/admin/guards', () => ({ apiRequireAdmin: async () => ({ id: 'owner' }) }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: client }));

it.each([true, false])('handles overlapping approval and records real outbox results (complete=%s)', async complete => {
  const ids = Array.from({ length: 1001 }, (_, i) => 'profile-' + i);
  let status = 'pending';
  const insert = vi.fn(async (_rows: unknown[]) => ({ error: null }));
  client.mockResolvedValue({ from(table: string) {
    if (table === 'notification_outbox') return { insert };
    if (table === 'audit_logs') return { insert: () => Promise.resolve({ error: null }) };
    if (table === 'profiles') return { select: () => ({ in: (_key: string, batch: string[]) => Promise.resolve({
      data: batch.filter(id => complete || id !== ids.at(-1)).map(id => ({ id, email: id + '@example.invalid' })), error: null,
    }) }) };
    expect(table).toBe('ellie_pending_actions');
    let update: { status: string } | null = null;
    const filters = new Map<string, string>();
    const query = {
      select: () => query, update: (patch: {status: string}) => { update = patch; return query; },
      eq: (key: string, val: string) => { filters.set(key, val); return query; },
      single: async () => ({ data: { action_type: 'send_reminder', params: { userIds: ids, message: 'Applications close on Friday.' }, created_at: new Date().toISOString() } }),
      maybeSingle: async () => {
        expect(filters.get('requested_by')).toBe('owner');
        expect(filters.get('status')).toBe('pending');
        if (status !== 'pending') return { data: null };
        status = update!.status;
        return { data: { id: 'action' } };
      },
      then: (resolve: (r: unknown) => unknown) => {
        if (update) status = update.status;
        return resolve({ error: null });
      },
    };
    return query;
  } });
  const approve = () => POST(new NextRequest('https://admin.example.test/api/admin/ai-assistant/approve',
    { method: 'POST', body: JSON.stringify({ decision: 'approve', actionId: 'action' }) }));
  const responses = await Promise.all([approve(), approve()]);
  expect(responses.map(r => r.status).sort()).toEqual([200, 409]);
  const recorded = await responses.find(r => r.status === 200)!.json();
  expect(recorded.ok).toBe(complete);
  expect(status).toBe(complete ? 'executed' : 'failed');
  expect(insert).toHaveBeenCalledTimes(complete ? 1 : 0);
  if (complete) expect(recorded.result.data.count).toBe(ids.length);
});
