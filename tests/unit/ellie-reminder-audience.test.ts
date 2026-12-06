import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { executeEllieAction } from '@/lib/ellie/executor';

it.each([false, true])('reads every approved profile before the single atomic insert (missing=%s)', async missing => {
  const ids = Array.from({ length: 251 }, (_, index) => 'profile-' + index);
  const insert = vi.fn(async () => ({ error: null }));
  const lookup = vi.fn(async (_field: string, batch: string[]) => ({
    data: batch.filter(id => !(missing && id === ids.at(-1))).map(id => ({ id, email: id + '@example.invalid', full_name: id })),
    error: null,
  }));
  const db = { from: (table: string) => table === 'profiles' ? { select: () => ({ in: lookup }) } : { insert } };
  const result = await executeEllieAction('send_reminder', { userIds: [...ids, ids[0]] }, db as unknown as SupabaseClient);
  expect(lookup.mock.calls.map(call => call[1].length)).toEqual([100, 100, 51]);
  expect(result.success).toBe(!missing);
  if (missing) expect(insert).not.toHaveBeenCalled();
  else {
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert.mock.calls[0][0]).toHaveLength(ids.length);
  }
});

import { executeGovernedEllieAction } from '@/lib/ellie/governed-executor';

it.each([false, true])('preserves every approved recipient on the canonical outbox path (missing=%s)', async missing => {
  const ids = Array.from({ length: 1001 }, (_, index) => 'profile-' + index);
  const insert = vi.fn(async (_rows: { id: string; entity_id: string; template_data: { message: string } }[]) => ({ error: null }));
  const load = vi.fn(async (_field: string, batch: string[]) => ({
    data: batch.filter(id => !(missing && id === ids.at(-1))).map(id => ({ id, email: id + '@example.invalid', full_name: id })),
    error: null,
  }));
  const db = { from: (table: string) => {
    if (table === 'profiles') return { select: () => ({ in: load }) };
    expect(table).toBe('notification_outbox');
    return { insert };
  } };
  const result = await executeGovernedEllieAction('send_reminder', { userIds: ids, message: 'Applications close on Friday.' },
    db as unknown as SupabaseClient, { mode: 'human_approved', actorId: 'coordinator', reason: 'Approved action' });
  expect(load.mock.calls.map(call => call[1].length)).toEqual([...Array(10).fill(100), 1]);
  expect(result.success).toBe(!missing);
  if (missing) { expect(insert).not.toHaveBeenCalled(); return; }
  expect(insert).toHaveBeenCalledTimes(1);
  const rows = insert.mock.calls[0][0];
  expect(rows.map(row => row.entity_id)).toEqual(ids);
  expect(rows.every(row => row.template_data.message === 'Applications close on Friday.')).toBe(true);
  expect(result.data).toMatchObject({ count: 1001, notificationIds: rows.map(row => row.id) });
});
