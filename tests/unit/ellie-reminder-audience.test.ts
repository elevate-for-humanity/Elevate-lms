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
