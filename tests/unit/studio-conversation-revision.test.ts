// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { PUT } from '@/apps/admin/app/api/admin/dev-studio/conversations/route';

const current = vi.hoisted(() => ({
  id: 'original', user_id: 'owner', updated_at: '2026-12-07T00:00:00.000002Z',
  messages: [{role:'assistant',content:'Reply saved in another tab'}],
}));
vi.mock('@/lib/api/withRateLimit', () => ({applyRateLimit: async () => null}));
vi.mock('@/lib/devstudio/api-auth', () => ({apiRequireDevStudio: async () => ({id:'owner'})}));
vi.mock('@/lib/supabase/admin', () => ({requireAdminClient: async () => ({from: () => {
  const filters = new Map<string, unknown>();
  let values: Partial<typeof current> | undefined;
  const query = {
    select: () => query,
    update: (fields: Partial<typeof current>) => { values = fields; return query; },
    eq: (key: string, value: unknown) => { filters.set(key,value); return query; },
    maybeSingle: async () => {
      if (![...filters].every(([k,v]) => current[k as keyof typeof current] === v))
        return {data:null,error:null};
      if (values) Object.assign(current, values);
      return {data:structuredClone(current), error:null};
    },
  };
  return query;
}})}));
const newer = {role:'assistant',content:'Reply saved in another tab'};
const pending = {role:'user',content:'/team',teamReviewSubmissionId:'submission'};
beforeEach(() => { current.updated_at='2026-12-07T00:00:00.000002Z'; current.messages=[newer]; });
const save = (body:Record<string,unknown>) => PUT(new NextRequest('http://localhost/api/admin/dev-studio/conversations', {
  method:'PUT',body:JSON.stringify({id:'original',...body}),
}));
it.each([null, '2026-12-07T00:00:00.000001Z'])('rejects stale snapshots without losing a newer saved reply', async revision => {
  const response=await save({messages:[pending],...(revision?{expectedUpdatedAt:revision}:{})});
  expect(response.status).toBe(409);
  expect((await response.json()).conversation.messages).toEqual([newer]);
  expect(current.messages).toEqual([newer]);
});
it('accepts a compatible legacy append and returns the revision for the next save', async () => {
  const response=await save({messages:[newer,pending]});
  expect(response.status).toBe(200);
  expect((await response.json()).conversation.updated_at).toBe(current.updated_at);
  expect(current.messages).toEqual([newer,pending]);
});
