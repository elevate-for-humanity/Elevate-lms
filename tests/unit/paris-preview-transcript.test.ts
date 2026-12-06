// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

type Row = { id: string; role: string; content: string; user_id: string; session_id: string; expires_at: string; created_at: string };
const fixture = vi.hoisted(() => ({
  actor: 'qa-admin', subject: 'qa-holder-a', failInsert: false, failRead: false,
  signedIn: true, shop: 'shop-a', allowed: true, assurance: true as unknown, assuranceError: false, command: vi.fn(), chat: vi.fn(), learnerCourse: vi.fn(), rows: [] as Row[], inserts: [] as Row[][],
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    has: (key: string) => key === 'elevate_portal_preview_user',
    get: (key: string) => key === 'elevate_portal_preview_user' ? { value: fixture.subject } : undefined,
  }),
}));
function profileQuery() {
  return { select: () => ({ eq: (_col: string, id: string) => ({
    maybeSingle: async () => ({ data: { id, role: id === fixture.actor ? 'admin' : 'program_holder', is_active: true } }),
  }) }) };
}
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: fixture.signedIn ? { id: fixture.actor } : null } }) },
  rpc: async (name: string) => {
    expect(name).toBe('hvac_simulation_session_ready');
    return { data: fixture.assurance, error: fixture.assuranceError ? { message: 'RPC unavailable' } : null };
  },
  from: (table: string) => {
    if (table === 'profiles') return profileQuery();
    throw new Error('authenticated role has no direct transcript grants');
  },
}) }));
function adminClient() { return {
  from: (table: string) => {
    if (table === 'profiles') return profileQuery();
    expect(table).toBe('ai_conversation_memory');
    return {
    insert: async (rows: Row[]) => {
      fixture.inserts.push(rows);
      if (fixture.failInsert || rows.some(row => fixture.rows.some(r => r.id === row.id)))
        return { error: { code: 'constraint' } };
      const timestamp = new Date(Date.now() + fixture.inserts.length).toISOString();
      fixture.rows.push(...rows.map(row => ({ ...row, created_at: row.created_at ?? timestamp })));
      return { error: null };
    },
    select: () => {
      let rows = fixture.rows.slice();
      const orders: Array<{ key: keyof Row; direction: number }> = [];
      const result = () => {
        rows.sort((a, b) => {
          for (const { key, direction } of orders) {
            const difference = a[key].localeCompare(b[key]);
            if (difference) return direction * difference;
          }
          return 0;
        });
        return { data: rows, error: fixture.failRead ? { code: 'read_failed' } : null };
      };
      const query = {
        eq(key: keyof Row, value: string) { rows = rows.filter(row => row[key] === value); return query; },
        gt(key: keyof Row, value: string) { rows = rows.filter(row => row[key] > value); return query; },
        in(key: keyof Row, values: string[]) { rows = rows.filter(row => values.includes(row[key])); return query; },
        order(key: keyof Row, options?: { ascending?: boolean }) {
          orders.push({ key, direction: options?.ascending === false ? -1 : 1 }); return query;
        },
        limit(n: number) { const r = result(); return { ...r, data: r.data.slice(0, n) }; },
        then(resolve: (v: ReturnType<typeof result>) => unknown) { return Promise.resolve(result()).then(resolve); },
      };
      return query;
    },
    };
  },
}; }
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => adminClient(), getAdminClient: async () => adminClient() }));
vi.mock('@/lib/auth/require-program-holder', () => ({
  requireProgramHolder: async () => {
    if (!fixture.allowed) {
      const error = Object.assign(new Error('redirect'), {digest: 'NEXT_REDIRECT;replace;/unauthorized;307;'});
      throw error;
    }
    return { mode: 'preview', profile: { id: fixture.subject }, holderId: 'holder-program' };
  },
}));
vi.mock('@/lib/partner/board', () => ({resolvePartnerForBoard: async () => ({ id: fixture.shop })}));
vi.mock('@/lib/paris/portal-read-tools', () => ({
  executePortalReadCommand: fixture.command, authenticatePartnerPortalGuidance: async () => fixture.allowed,
}));
vi.mock('@/lib/paris/trusted-learner-course', () => ({ loadTrustedLearnerCourse: fixture.learnerCourse }));
vi.mock('@/lib/ai/ai-service', () => ({ aiChat: fixture.chat }));
vi.mock('@/lib/secrets', () => ({ refreshSecrets: async () => undefined }));
vi.mock('@/lib/api/withRuntime', () => ({ withRuntime: (handler: unknown) => handler }));
vi.mock('@/lib/audit/withApiAudit', () => ({ withApiAudit: (_name: string, handler: unknown) => handler }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn() } }));
import { GET, POST } from '@/apps/lms/app/api/ai-chat/route';
const base = 'https://example.invalid/api/ai-chat';
const conversationId = 'shared-conversation';
const message = (content: string, role = 'user') => ({ content, role });
function write(subjectId: string, exchangeId: string, messages = [message('How many?')]) {
  return POST(new NextRequest(base, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, context: { surface: 'portal', page: '/program-holder/dashboard', conversationId, subjectId: subjectId + ':holder-program', exchangeId } }) }));
}
function read(subjectId: string) {
  return GET(new NextRequest(base + '?' + new URLSearchParams({ subjectId: subjectId + ':holder-program', surface: 'portal', conversationId, page: '/program-holder/dashboard' })));
}
beforeEach(() => {
  vi.resetAllMocks();
  fixture.subject = 'qa-holder-a'; fixture.rows.length = 0; fixture.inserts.length = 0;
  fixture.failRead = false; fixture.failInsert = false; fixture.allowed = true; fixture.signedIn = true; fixture.shop = 'shop-a'; fixture.assurance = true; fixture.assuranceError = false;
});

it('partitions two same-role previews under one authenticated admin even when the conversation ids are identical', async () => {
  fixture.command.mockResolvedValue('Three applicants for A');
  expect((await write('qa-holder-a', 'exchange-a')).status).toBe(200);
  fixture.subject = 'qa-holder-b';
  expect(await (await read('qa-holder-b')).json()).toEqual({ messages: [] });
  expect((await read('qa-holder-a')).status).toBe(409);
  expect((await write('qa-holder-a', 'exchange-x')).status).toBe(409);
  fixture.command.mockResolvedValue('Two applicants for B');
  expect((await write('qa-holder-b', 'exchange-b')).status).toBe(200);
  expect((await (await read('qa-holder-b')).json()).messages.at(-1).content).toBe('Two applicants for B');
  fixture.subject = 'qa-holder-a';
  expect((await (await read('qa-holder-a')).json()).messages.at(-1).content).toBe('Three applicants for A');
  expect(new Set(fixture.rows.map(row => row.user_id))).toEqual(new Set(['qa-admin']));
});
it('writes one atomic pair, preserves the full reply and returns the original on a retried exchange', async () => {
  const reply = 'a'.repeat(3200) + ' original ending';
  fixture.command.mockResolvedValueOnce(reply).mockResolvedValueOnce('different generated replay');
  expect((await (await write(fixture.subject, 'exchange-a')).json()).reply).toBe(reply);
  expect((await (await write(fixture.subject, 'exchange-a')).json()).reply).toBe(reply);
  expect(fixture.rows).toHaveLength(2);
  expect(fixture.inserts.every(batch => batch.length === 2)).toBe(true);
  expect(fixture.inserts[0][0]).not.toHaveProperty('created_at');
  expect(fixture.rows[0].created_at).toBe(fixture.rows[1].created_at);
  expect((await (await read(fixture.subject)).json()).messages).toEqual([message('How many?'), message(reply, 'assistant')]);
});
it('returns the verified live reply with a storage warning when the atomic insert fails', async () => {
  fixture.failInsert = true; fixture.command.mockResolvedValue('a response');
  const response = await write(fixture.subject, 'exchange-a');
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ reply: 'a response', historyStatus: 'unavailable' });
  expect(fixture.rows).toEqual([]);
});
it('does not reintroduce expired input from an open browser into persistence or model context', async () => {
  fixture.command.mockResolvedValueOnce('old answer');
  await write(fixture.subject, 'exchange-a', [message('expired question')]);
  fixture.rows.forEach(row => { row.expires_at = '2000-01-01T00:00:00Z'; });
  fixture.chat.mockResolvedValue({ content: 'new answer', provider: 'owned' });
  const incoming = [message('expired question'), message('old answer', 'assistant'), message('new question')];
  expect((await write(fixture.subject, 'exchange-b', incoming)).status).toBe(200);
  expect(fixture.chat.mock.calls[0][0].messages.slice(1)).toEqual([message('new question')]);
  expect((await (await read(fixture.subject)).json()).messages).toEqual([message('new question'), message('new answer', 'assistant')]);
});
it('distinguishes unavailable storage from an empty or expired transcript', async () => {
  fixture.failRead = true;
  expect((await read(fixture.subject)).status).toBe(503);
  fixture.chat.mockResolvedValue({ content: 'Live answer', provider: 'owned' });
  const result = await write(fixture.subject, 'exchange-a', [message('stale private turn'), message('current question')]);
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({ reply: 'Live answer', historyStatus: 'unavailable' });
  expect(fixture.chat.mock.calls[0][0].messages.slice(1)).toEqual([message('current question')]);
  expect(fixture.inserts).toHaveLength(0);
});

it('rechecks current holder access before restoring or adding to a previously authorized conversation', async () => {
  fixture.command.mockResolvedValue('Private fixture count');
  expect((await write(fixture.subject, 'exchange-a')).status).toBe(200);
  fixture.allowed = false;
  expect((await read(fixture.subject)).status).toBe(403);
  expect((await write(fixture.subject, 'exchange-b')).status).toBe(403);
  expect(fixture.rows).toHaveLength(2);
});

it('denies learner restoration after the current enrollment no longer grants access', async () => {
  const response = await GET(new NextRequest(base + '?' + new URLSearchParams({
    conversationId, surface: 'learner', page: '/lms/dashboard', subjectId: fixture.subject,
  })));
  expect(response.status).toBe(403);
});

it('keeps long replies intact in storage while bounding each model input turn', async () => {
  const reply = 'r'.repeat(3000) + ' full ending';
  fixture.command.mockResolvedValueOnce(reply);
  await write(fixture.subject, 'exchange-a');
  fixture.chat.mockResolvedValue({ content: 'next', provider: 'owned' });
  await write(fixture.subject, 'exchange-b');
  const prior = fixture.chat.mock.calls[0][0].messages[2];
  expect(prior).toEqual(message(reply.slice(0, 2000), 'assistant'));
  expect((await (await read(fixture.subject)).json()).messages[1].content).toBe(reply);
});

it('rejects reuse of a committed exchange id for another question', async () => {
  fixture.command.mockResolvedValue('first answer');
  await write(fixture.subject, 'exchange-a');
  const response = await write(fixture.subject, 'exchange-a', [message('different question')]);
  expect(response.status).toBe(409);
  expect(fixture.rows).toHaveLength(2);
});

it('uses the verified preview learner for POST guidance and GET enrollment checks, even if the admin has a different course', async () => {
  const targetCourse = { courseTitle: 'Preview learner course', courseId: 'course-a', completedLessons: 1, totalLessons: 3, courseProgress: 33, nextLessonTitle: 'Practice' };
  fixture.learnerCourse.mockImplementation(async (_db: unknown, id: string) =>
    id === fixture.subject ? targetCourse : { ...targetCourse, courseTitle: 'Admin personal course' });
  fixture.chat.mockResolvedValue({ content: 'Learner guidance', provider: 'owned' });
  const context = { surface: 'learner', conversationId, subjectId: fixture.subject, page: '/apprentice' };
  const response = await POST(new NextRequest(base, {method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({ messages: [message('My course?')], context })}));
  expect(response.status).toBe(200);
  expect(fixture.chat.mock.calls[0][0].messages[0].content).toContain(targetCourse.courseTitle);
  expect(fixture.chat.mock.calls[0][0].messages[0].content).not.toContain('Admin personal course');
  expect(fixture.rows[0].user_id).toBe(fixture.actor);
  expect(fixture.rows[0].session_id).toContain(fixture.subject);
  const get = () => GET(new NextRequest(base + '?' + new URLSearchParams(context)));
  expect((await get()).status).toBe(200);
  expect(fixture.learnerCourse.mock.calls.map(([, id]) => id)).toEqual([fixture.subject, fixture.subject]);
  fixture.learnerCourse.mockResolvedValue(null);
  expect((await get()).status).toBe(403);
});

it.each([false, null, 'true'])('refuses protected transcript access unless the database approves this authenticated session (%s)', async (decision) => {
  fixture.assurance = decision;
  expect((await read(fixture.subject)).status).toBe(403);
  expect((await write(fixture.subject, 'exchange-a')).status).toBe(403);
  expect(fixture.command).not.toHaveBeenCalled();
  expect(fixture.inserts).toHaveLength(0);
});
it('does not fall back to service access or run a record command if the session policy cannot be checked', async () => {
  fixture.assuranceError = true;
  expect((await read(fixture.subject)).status).toBe(503);
  expect((await write(fixture.subject, 'exchange-a')).status).toBe(503);
  expect(fixture.command).not.toHaveBeenCalled();
  expect(fixture.inserts).toHaveLength(0);
});

it('partitions Host Shop records by the verified partner and rejects stale submissions after a switch', async () => {
  const context = (subjectId: string) => ({surface:'portal',conversationId,subjectId,page:'/host-shop/dashboard'});
  const submit = (id:string, exchangeId:string) => POST(new NextRequest(base, {method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({messages:[message('How many?')],context:{...context(id),exchangeId}})}));
  const restore = (id:string) => GET(new NextRequest(base+'?'+new URLSearchParams(context(id))));
  fixture.command.mockResolvedValue('Shop A total');
  expect((await submit('shop-a','exchange-a')).status).toBe(200);
  fixture.shop = 'shop-b';
  expect((await restore('shop-a')).status).toBe(409);
  expect((await submit('shop-a','exchange-b')).status).toBe(409);
  expect(await (await restore('shop-b')).json()).toEqual({messages:[]});
  expect(fixture.rows).toHaveLength(2);
});

it('keeps a signed-only holder reply stateless and rejects a stale visible holder', async () => {
  fixture.signedIn = false;
  fixture.command.mockResolvedValue('Read-only guidance');
  const response = await write(fixture.subject,'exchange-a');
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({reply:'Read-only guidance',historyStatus:'unavailable'});
  expect((await write('different-subject','exchange-b')).status).toBe(409);
  expect((await read(fixture.subject)).status).toBe(401);
  expect(fixture.rows).toHaveLength(0);
});

it('restores unexpired old learner turns only for the signed-in learner and their own workspace', async () => {
  fixture.subject = fixture.actor;
  fixture.learnerCourse.mockResolvedValue({ courseTitle: 'Practice' });
  const oldSession = 'paris:learner:' + conversationId;
  const row = { id: 'previous', user_id: fixture.actor, session_id: oldSession,
    role: 'user', content: 'Previous question', created_at: '2025-01-01', expires_at: '2099-01-01' };
  fixture.rows.push(row, {...row, id: 'expired', content: 'Expired question', expires_at: '2000-01-01'},
    {...row, id: 'other', user_id: 'another-learner', content: 'Another learner'});
  const restore = () => GET(new NextRequest(base + '?' + new URLSearchParams({
    conversationId, surface: 'learner', page: '/lms/dashboard', subjectId: fixture.subject,
  })));
  expect(await (await restore()).json()).toEqual({ messages: [message('Previous question')] });
  fixture.subject = 'previewed-learner';
  expect(await (await restore()).json()).toEqual({ messages: [] });
});

it('supplies visible prior turns to a verified stateless holder follow-up', async () => {
  fixture.signedIn = false;
  fixture.command.mockResolvedValue(null);
  fixture.chat.mockResolvedValue({ content: 'Revised draft', provider: 'owned' });
  const turns = [message('Draft a welcome'), message('Welcome to class', 'assistant'), message('Make that shorter')];
  const result = await write(fixture.subject, 'exchange-b', turns);
  expect(result.status).toBe(200);
  expect(fixture.chat.mock.calls[0][0].messages.slice(1)).toEqual(turns);
  expect(fixture.rows).toHaveLength(0);
});
