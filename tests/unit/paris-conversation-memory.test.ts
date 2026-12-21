import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildParisMemoryScope } from '@/lib/ai/paris-engine.mjs';

import {
  appendParisConversationTurns,
  parisMemoryFor,
  buildParisConversationSessionId,
  isValidParisConversationId,
  loadParisConversationHistory,
  mergeParisConversationTurns,
  newParisConversationTurns,
  PARIS_CONVERSATION_HISTORY_LIMIT,
  PARIS_CONVERSATION_MEMORY_TTL_MS,
  type ParisConversationTurn,
} from '@/lib/paris/conversation-memory';

/**
 * In-memory stand-in for the ai_conversation_memory table that applies the
 * same filters the module issues (user_id, session_id, expires_at), so the
 * isolation tests exercise the real query shape instead of a stub that
 * returns whatever it was seeded with.
 */
type StoredRow = {
  user_id: string;
  session_id: string;
  role: string;
  content: string;
  created_at: string;
  expires_at: string;
  paris_surface?: string;
};

function createFakeDb(seed: StoredRow[] = [], options: { failWrite?: boolean; omitOwnerFilters?: boolean } = {}) {
  const rows: StoredRow[] = [...seed];
  let clock = Date.parse('2026-12-06T12:00:00.000Z');

  const db = {
    rows,
    from(table: string) {
      if (table !== 'ai_conversation_memory') throw new Error(`unexpected table ${table}`);
      return {
        select() {
          const filters: Array<[string, string]> = [];
          let expiresAfter: string | null = null;
          let limitCount = Number.POSITIVE_INFINITY;
          let ascending = true;
          const query = {
            eq(column: string, value: string) {
              filters.push([column, value]);
              return query;
            },
            gt(column: string, value: string) {
              if (column === 'expires_at') expiresAfter = value;
              return query;
            },
            order(_column: string, options?: { ascending?: boolean }) {
              ascending = options?.ascending !== false;
              return query;
            },
            limit(count: number) {
              limitCount = count;
              return Promise.resolve({
                data: rows
                  .filter((row) =>
                    options.omitOwnerFilters || filters.every(([column, value]) => {
                      if (column === 'user_id') return row.user_id === value;
                      if (column === 'session_id') return row.session_id === value;
                      return true;
                    }),
                  )
                  .filter((row) => expiresAfter === null || row.expires_at > expiresAfter)
                  .sort((a, b) =>
                    ascending
                      ? a.created_at.localeCompare(b.created_at)
                      : b.created_at.localeCompare(a.created_at),
                  )
                  .slice(0, limitCount)
                  .map((row) => ({ ...row })),
                error: null,
              });
            },
          };
          return query;
        },
        insert(newRows: Array<Omit<StoredRow, 'created_at'>> | Omit<StoredRow, 'created_at'>) {
          if (options.failWrite) return Promise.resolve({ error: new Error('write unavailable') });
          for (const row of Array.isArray(newRows) ? newRows : [newRows]) {
            clock += 1000;
            rows.push({ ...row, created_at: new Date(clock).toISOString() });
          }
          return Promise.resolve({ error: null });
        },
      };
    },
  };
  return db;
}

const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CONVERSATION_ID = 'conv-12345678';
const SESSION_A = buildParisConversationSessionId('portal', CONVERSATION_ID);

// Control the wall clock for every seeded read, including tenant isolation tests.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-06T12:00:00.000Z'));
});
afterEach(() => { vi.useRealTimers(); });

const FUTURE = '2027-01-01T00:00:00.000Z';
const PAST = '2020-01-01T00:00:00.000Z';

function seedRow(overrides: Partial<StoredRow>): StoredRow {
  return {
    user_id: USER_A,
    session_id: SESSION_A,
    role: 'user',
    content: 'seed',
    created_at: '2026-12-06T10:00:00.000Z',
    expires_at: FUTURE,
    ...overrides,
  };
}

describe('paris conversation memory — session ids', () => {
  it('namespaces sessions by surface so portal and learner chats never collide', () => {
    expect(buildParisConversationSessionId('portal', CONVERSATION_ID)).toBe(
      'paris:portal:conv-12345678',
    );
    expect(buildParisConversationSessionId('learner', CONVERSATION_ID)).toBe(
      'paris:learner:conv-12345678',
    );
  });

  it('accepts uuid and slug conversation ids, rejects anything else', () => {
    expect(isValidParisConversationId('0f8fad5b-d9cb-469f-a165-70867728950e')).toBe(true);
    expect(isValidParisConversationId(CONVERSATION_ID)).toBe(true);
    expect(isValidParisConversationId('short')).toBe(false);
    expect(isValidParisConversationId('has spaces in it')).toBe(false);
    expect(isValidParisConversationId('../etc/passwd')).toBe(false);
    expect(isValidParisConversationId(null)).toBe(false);
    expect(isValidParisConversationId(undefined)).toBe(false);
    expect(isValidParisConversationId(42)).toBe(false);
  });
});

describe('paris conversation memory — write and read back', () => {
  it('persists turns keyed to the user and session with a 7-day expiry, then reads them back in order', async () => {
    const db = createFakeDb();
    const now = new Date('2026-12-06T12:00:00.000Z');
    const turns: ParisConversationTurn[] = [
      { role: 'user', content: 'How many applicants are waiting?' },
      { role: 'assistant', content: '3 applicants await review.' },
    ];

    await expect(
      appendParisConversationTurns(db as never, USER_A, SESSION_A, turns, now),
    ).resolves.toBe(true);

    expect(db.rows).toHaveLength(2);
    for (const row of db.rows) {
      expect(row.user_id).toBe(USER_A);
      expect(row.session_id).toBe(SESSION_A);
      expect(Date.parse(row.expires_at)).toBe(now.getTime() + PARIS_CONVERSATION_MEMORY_TTL_MS);
    }

    // The read is judged at the same pinned instant as the write. It used to
    // fall back to the wall clock, so this round-trip silently expired in
    // real time once the calendar passed now + TTL (2026-12-13T12:00Z) and
    // the test began failing without any code change.
    const history = await loadParisConversationHistory(
      db as never,
      USER_A,
      SESSION_A,
      PARIS_CONVERSATION_HISTORY_LIMIT,
      now,
    );
    expect(history).toEqual(turns);
    const expiry = now.getTime() + 7 * 24 * 60 * 60 * 1000;
    vi.setSystemTime(expiry - 1);
    expect(await loadParisConversationHistory(db as never, USER_A, SESSION_A)).toEqual(turns);
    vi.setSystemTime(expiry);
    expect(await loadParisConversationHistory(db as never, USER_A, SESSION_A)).toEqual([]);
    // The database predicate and the second ownership/expiry check must use
    // one instant even if the system clock has advanced beyond that time.
    expect(await loadParisConversationHistory(db as never, USER_A, SESSION_A,
      PARIS_CONVERSATION_HISTORY_LIMIT, now)).toEqual(turns);
  });

  it('skips expired rows when reading history back', async () => {
    const db = createFakeDb([
      seedRow({ content: 'expired turn', expires_at: PAST }),
      seedRow({ content: 'live turn', created_at: '2026-12-06T10:01:00.000Z' }),
    ]);
    const history = await loadParisConversationHistory(db as never, USER_A, SESSION_A);
    expect(history).toEqual([{ role: 'user', content: 'live turn' }]);
  });

  it('treats an empty append as a no-op success', async () => {
    const db = createFakeDb();
    await expect(appendParisConversationTurns(db as never, USER_A, SESSION_A, [])).resolves.toBe(
      true,
    );
    expect(db.rows).toHaveLength(0);
  });

  it('loads the newest window of a long conversation, oldest first', async () => {
    const db = createFakeDb(
      [1, 2, 3, 4, 5].map((n) =>
        seedRow({
          content: `turn ${n}`,
          created_at: `2026-12-06T10:0${n}:00.000Z`,
        }),
      ),
    );
    const history = await loadParisConversationHistory(db as never, USER_A, SESSION_A, 3);
    expect(history.map((turn) => turn.content)).toEqual(['turn 3', 'turn 4', 'turn 5']);
  });
});

describe('paris conversation memory — per-user isolation', () => {
  it("never returns another user's turns, even for the same conversation id", async () => {
    const db = createFakeDb([
      seedRow({ content: 'A private question' }),
      seedRow({
        role: 'assistant',
        content: 'A private answer',
        created_at: '2026-12-06T10:01:00.000Z',
      }),
      seedRow({ user_id: USER_B, content: 'B own turn', created_at: '2026-12-06T10:02:00.000Z' }),
    ]);

    const forB = await loadParisConversationHistory(db as never, USER_B, SESSION_A);
    expect(forB).toEqual([{ role: 'user', content: 'B own turn' }]);

    const forA = await loadParisConversationHistory(db as never, USER_A, SESSION_A);
    expect(forA.map((turn) => turn.content)).toEqual(['A private question', 'A private answer']);
  });

  it("keeps surfaces apart: a learner session id does not read portal turns", async () => {
    const db = createFakeDb([seedRow({ content: 'portal only' })]);
    const learnerSession = buildParisConversationSessionId('learner', CONVERSATION_ID);
    await expect(loadParisConversationHistory(db as never, USER_A, learnerSession)).resolves.toEqual(
      [],
    );
  });

  it("a second user appending under the same conversation id writes rows under their own id only", async () => {
    const db = createFakeDb();
    await appendParisConversationTurns(db as never, USER_B, SESSION_A, [
      { role: 'user', content: 'B turn in same-named conversation' },
    ]);
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0].user_id).toBe(USER_B);
    await expect(loadParisConversationHistory(db as never, USER_A, SESSION_A)).resolves.toEqual([]);
  });
});

describe('paris conversation memory — merge', () => {
  const stored: ParisConversationTurn[] = [
    { role: 'user', content: 'first question' },
    { role: 'assistant', content: 'first answer' },
    { role: 'user', content: 'second question' },
    { role: 'assistant', content: 'second answer' },
  ];

  it('appends only the new client turns after the stored overlap', () => {
    const incoming: ParisConversationTurn[] = [
      { role: 'user', content: 'second question' },
      { role: 'assistant', content: 'second answer' },
      { role: 'user', content: 'third question' },
    ];
    expect(mergeParisConversationTurns(stored, incoming)).toEqual([
      ...stored,
      { role: 'user', content: 'third question' },
    ]);
    expect(newParisConversationTurns(stored, incoming)).toEqual([
      { role: 'user', content: 'third question' },
    ]);
  });

  it('returns the full client history when nothing is stored yet', () => {
    expect(mergeParisConversationTurns([], stored)).toEqual(stored);
    expect(newParisConversationTurns([], stored)).toEqual(stored);
  });

  it('adds nothing when the client history is entirely stored already', () => {
    expect(mergeParisConversationTurns(stored, stored.slice(1))).toEqual(stored);
    expect(newParisConversationTurns(stored, stored.slice(1))).toEqual([]);
  });

  it('keeps a repeated short message that is genuinely new', () => {
    const incoming: ParisConversationTurn[] = [
      { role: 'assistant', content: 'second answer' },
      { role: 'user', content: 'yes' },
    ];
    expect(newParisConversationTurns(stored, incoming)).toEqual([
      { role: 'user', content: 'yes' },
    ]);
  });
});

describe('the unified production memory adapter', () => {
  const scope = buildParisMemoryScope({ tenantId: 'tenant', userId: USER_A, conversationId: CONVERSATION_ID });
  it('rejects an unsuccessful storage write', async () => {
    const memory = parisMemoryFor(createFakeDb([], {failWrite:true}) as never);
    await expect(memory.remember(scope, 'portal', [{role:'user', content:'question'}])).rejects.toThrow('PARIS_MEMORY_WRITE_UNAVAILABLE');
  });

  it('reads independent ownership and source labels from storage', async () => {
    const db = createFakeDb([
      seedRow({ user_id: USER_B, session_id: scope.sessionId, content: 'other owner' }),
      seedRow({ user_id: USER_A, session_id: 'other-session', content: 'other session' }),
    ], {omitOwnerFilters:true});
    const memory = parisMemoryFor(db as never);
    await memory.remember(scope, 'portal', [{role:'user', content:'question'}]);
    await memory.remember(scope, 'admissions', [{role:'assistant', content:'answer'}]);
    expect(await memory.recall(scope, 'portal')).toEqual([
      {role:'user', content:'question', surface:'portal'},
      {role:'assistant', content:'answer', surface:'admissions'},
    ]);
  });
});

describe('exact exchange evidence', () => {
  it.each(['id', 'session_id', 'user_id', 'expires_at'] as const)('rejects a pair with the wrong %s even if the store ignores a filter', async (field) => {
    const {loadParisExchange} = await import('@/lib/paris/conversation-memory');
    const {parisExchangeKey,parisExchangeRowId} = await import('@/lib/paris/conversation-storage-keys.mjs');
    const exchange = 'exchange-1234';
    const key = parisExchangeKey(USER_A, SESSION_A, exchange);
    const rows = ['user','assistant'].map((role,index) => ({
      ...seedRow({role, expires_at:new Date(Date.now()+60000).toISOString()}), id:parisExchangeRowId(key,index),
    }));
    const q = {select:()=>q,eq:()=>q,gt:()=>q,in:()=>q,order:async()=>({data:rows,error:null})};
    const read = () => loadParisExchange({from:()=>q} as never, USER_A, SESSION_A, exchange);
    expect((await read()).status).toBe('saved');
    rows[1][field] = field === 'expires_at' ? PAST : 'unrelated';
    expect((await read()).status).toBe('conflict');
  });
});

it('keeps the shared memory spine bound to the original tenant, user and conversation across surfaces', async () => {
  const db = createFakeDb();
  const memory = parisMemoryFor(db as never);
  const scope = buildParisMemoryScope({tenantId:'org-a', userId:USER_A, conversationId:CONVERSATION_ID});
  const turns = [{role:'user' as const,content:'Question'}, {role:'assistant' as const,content:'Reply'}];
  expect(await memory.remember(scope,'portal',turns)).toBe(2);
  expect(await memory.recall(scope,'admissions')).toEqual(turns.map(turn=>({...turn,surface:'portal'})));
  for (const change of [{tenantId:'org-b'},{userId:USER_B},{conversationId:'conv-different'}]) {
    await expect(memory.recall({...scope,...change},'portal')).rejects.toThrow('PARIS_MEMORY_SCOPE_INVALID');
    expect(await memory.recall(buildParisMemoryScope({...scope,...change}),'portal')).toEqual([]);
  }
  vi.setSystemTime(Date.now()+PARIS_CONVERSATION_MEMORY_TTL_MS);
  expect(await memory.recall(scope,'portal')).toEqual([]);
  expect(db.rows).toHaveLength(2);
});
