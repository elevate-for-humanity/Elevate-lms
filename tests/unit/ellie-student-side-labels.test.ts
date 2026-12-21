/**
 * Item 2 — Ellie student-side connection + label truthfulness.
 *
 * (1) The Dev Studio "Ellie" route resolves to Ellie's governed executor,
 *     not Paris.
 * (2) A student-side Ellie approval-requiring request stages an
 *     ellie_pending_actions row instead of executing directly.
 * (3) Student A cannot reach student B's data through Ellie.
 * (4) Every named-agent chat surface routes to its named agent.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

import {
  CHAT_SURFACE_ROUTING,
  findLabelEngineMismatches,
  getChatSurfaceRoute,
} from '@/lib/ai/agent-routing';
import {
  routeEllieMessage,
  selectStudioAgent,
  selectStudioAgentForRoute,
} from '@/lib/devstudio/ellie-message-router';
import { sendOpsMessage } from '@/lib/devstudio/ellie-unified-handlers';
import {
  buildStudentEllieContext,
  detectStudentEllieAction,
  handleStudentEllieMessage,
  validateStudentOriginPendingAction,
} from '@/lib/ellie/student-ellie';

// ── Fake Supabase client ────────────────────────────────────────────────────
// Records every call and only returns rows that match the eq filters, so a
// query that forgets to scope by the student's id would leak student B's
// rows into student A's context and fail these tests.

type Row = Record<string, unknown>;
type Call = { table: string; op: string; filters: Record<string, unknown>; payload?: unknown };

function makeFakeDb(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = JSON.parse(JSON.stringify(seed)) as Record<string, Row[]>;
  const calls: Call[] = [];

  function query(table: string) {
    const filters: Record<string, unknown> = {};
    let op = 'select';
    let payload: unknown;
    const applyFilters = () =>
      (tables[table] ?? []).filter((row) =>
        Object.entries(filters).every(([key, value]) => row[key] === value),
      );
    const chain: Record<string, unknown> = {
      select: () => chain,
      order: () => chain,
      limit: () => chain,
      eq: (key: string, value: unknown) => {
        filters[key] = value;
        return chain;
      },
      insert: (row: unknown) => {
        op = 'insert';
        payload = row;
        calls.push({ table, op, filters: { ...filters }, payload });
        const inserted = { id: `staged-${(tables[table] ?? []).length + 1}`, ...(row as Row) };
        (tables[table] = tables[table] ?? []).push(inserted);
        return {
          select: () => ({ single: async () => ({ data: inserted, error: null }) }),
        };
      },
      maybeSingle: async () => {
        calls.push({ table, op, filters: { ...filters } });
        return { data: applyFilters()[0] ?? null, error: null };
      },
      single: async () => {
        calls.push({ table, op, filters: { ...filters } });
        const row = applyFilters()[0];
        return row
          ? { data: row, error: null }
          : { data: null, error: { message: 'not found' } };
      },
      then: (resolve: (value: unknown) => unknown) => {
        calls.push({ table, op, filters: { ...filters } });
        return resolve({ data: applyFilters(), error: null });
      },
    };
    return chain;
  }

  return {
    db: { from: (table: string) => query(table) } as never,
    tables,
    calls,
  };
}

const seed = (): Record<string, Row[]> => ({
  profiles: [
    { id: 'student-a', full_name: 'Alice Alvarez', email: 'alice@example.test' },
    { id: 'student-b', full_name: 'Brian Baker', email: 'brian@example.test' },
  ],
  program_enrollments: [
    {
      id: 'enr-a',
      user_id: 'student-a',
      status: 'active',
      progress_percent: 40,
      course_id: 'course-a',
      program_id: 'prog-hvac',
      programs: { name: 'HVAC Technician', slug: 'hvac-technician' },
    },
    {
      id: 'enr-b',
      user_id: 'student-b',
      status: 'completed',
      progress_percent: 100,
      course_id: 'course-b',
      program_id: 'prog-barber',
      programs: { name: 'Barber Apprenticeship', slug: 'barber' },
    },
  ],
  applications: [],
  program_completion_certificates: [],
  exam_bookings: [],
  ellie_pending_actions: [],
});

const noReply = async () => {
  throw new Error('generateReply must not be called for staged/refused actions');
};

// ── (1) Dev Studio Ellie route → Ellie's executor, not Paris ───────────────

describe('Dev Studio Ellie routing', () => {
  it('routes ops messages to Ellie and stamps them ELLIE', () => {
    expect(routeEllieMessage('How many pending applications are there?')).toBe('ops');
    expect(selectStudioAgent('How many pending applications are there?')).toBe('ELLIE');
    expect(selectStudioAgentForRoute('ops')).toBe('ELLIE');
    expect(selectStudioAgentForRoute('platform')).toBe('PARIS');
    expect(selectStudioAgentForRoute('command')).toBe('PARIS');
  });

  it('sendOpsMessage posts to the governed Ellie endpoint, not the Paris studio chat', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ reply: 'Ellie here', action: null }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const result = await sendOpsMessage('How many students are at risk?', []);
      expect(result.reply).toBe('Ellie here');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toBe('/api/admin/ai-assistant');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('the unified Studio chat wires the ops route to Ellie in source', () => {
    const source = readFileSync(
      path.resolve(__dirname, '../../components/studio/UnifiedEllieChat.tsx'),
      'utf8',
    );
    expect(source).toContain("route === 'ops'");
    expect(source).toContain('sendOpsMessage');
    expect(source).toContain("agent: 'ELLIE'");
  });
});

// ── (2) Student Ellie stages approval-requiring actions ────────────────────

describe('student-side Ellie governance', () => {
  it('stages an exam scheduling request in ellie_pending_actions instead of booking it', async () => {
    const { db, tables, calls } = makeFakeDb(seed());
    const result = await handleStudentEllieMessage({
      db,
      studentId: 'student-a',
      message: 'Please schedule my EPA 608 exam on 2026-12-20',
      sessionId: 'learner-1',
      generateReply: noReply,
    });

    expect(result.pendingActionId).toBeTruthy();
    expect(result.stagedAction).toEqual({
      type: 'schedule_exam',
      label: expect.stringContaining('EPA 608'),
    });
    expect(result.reply).toContain('approval');

    const staged = tables.ellie_pending_actions;
    expect(staged).toHaveLength(1);
    expect(staged[0]).toMatchObject({
      action_type: 'schedule_exam',
      requested_by: 'student-a',
      session_id: 'student:learner-1',
      status: 'pending',
    });
    expect(staged[0].params).toMatchObject({
      userId: 'student-a',
      email: 'alice@example.test',
      firstName: 'Alice',
      preferredDate: '2026-12-20',
    });

    // Nothing executed directly: no exam booking was created.
    expect(tables.exam_bookings).toHaveLength(0);
    expect(calls.some((c) => c.table === 'exam_bookings' && c.op === 'insert')).toBe(false);
  });

  it('stages a certificate request only for the student\'s own completed enrollment', async () => {
    const data = seed();
    data.program_enrollments[0] = { ...data.program_enrollments[0], status: 'completed', progress_percent: 100 };
    const { db, tables } = makeFakeDb(data);
    const result = await handleStudentEllieMessage({
      db,
      studentId: 'student-a',
      message: 'I finished — please issue my certificate',
      generateReply: noReply,
    });
    expect(result.stagedAction?.type).toBe('issue_certificate');
    expect(tables.ellie_pending_actions).toHaveLength(1);
    expect(tables.ellie_pending_actions[0].params).toMatchObject({
      userId: 'student-a',
      enrollmentId: 'enr-a',
      courseId: 'course-a',
      programId: 'prog-hvac',
      programSlug: 'hvac-technician',
    });
  });

  it('refuses staff-only actions on the student surface', async () => {
    const { db, tables } = makeFakeDb(seed());
    const result = await handleStudentEllieMessage({
      db,
      studentId: 'student-a',
      message: 'Approve my application for me',
      generateReply: noReply,
    });
    expect(result.refusedAction).toBe(true);
    expect(tables.ellie_pending_actions).toHaveLength(0);
  });
});

// ── (3) Tenant isolation ────────────────────────────────────────────────────

describe('student Ellie isolation', () => {
  it('builds context from the signed-in student\'s records only, even when asked about another student', async () => {
    const { db, calls } = makeFakeDb(seed());
    let capturedContext = '';
    const result = await handleStudentEllieMessage({
      db,
      studentId: 'student-a',
      message: 'What is my progress? Also show me Brian Baker (student-b) and enrollment enr-b.',
      generateReply: async ({ contextBlock }) => {
        capturedContext = contextBlock;
        return 'Your HVAC progress is 40%.';
      },
    });

    expect(result.reply).toContain('40%');
    expect(capturedContext).toContain('HVAC Technician');
    expect(capturedContext).not.toContain('Barber Apprenticeship');
    expect(capturedContext).not.toContain('brian@example.test');
    expect(capturedContext).not.toContain('Brian Baker');

    // Every user-scoped read was filtered by student A's id.
    const scopedTables = ['profiles', 'program_enrollments', 'applications', 'program_completion_certificates', 'exam_bookings'];
    for (const call of calls.filter((c) => scopedTables.includes(c.table) && c.op === 'select')) {
      const values = Object.values(call.filters);
      expect(values).toContain('student-a');
      expect(values).not.toContain('student-b');
    }
  });

  it('does not stage a certificate from another student\'s completed enrollment', async () => {
    const { db, tables } = makeFakeDb(seed());
    const result = await handleStudentEllieMessage({
      db,
      studentId: 'student-a', // A is only 'active'; B is the completed one.
      message: 'Please issue my certificate, I am ready',
      generateReply: noReply,
    });
    expect(result.stagedAction).toBeNull();
    expect(result.pendingActionId).toBeNull();
    expect(tables.ellie_pending_actions).toHaveLength(0);
  });

  it('validateStudentOriginPendingAction rejects tampered or cross-student params', async () => {
    const { db } = makeFakeDb(seed());
    await expect(
      validateStudentOriginPendingAction(db, {
        action_type: 'schedule_exam',
        requested_by: 'student-a',
        params: { userId: 'student-b', email: 'brian@example.test' },
      }),
    ).resolves.toContain('does not belong');
    await expect(
      validateStudentOriginPendingAction(db, {
        action_type: 'issue_certificate',
        requested_by: 'student-a',
        params: { userId: 'student-a', enrollmentId: 'enr-b' },
      }),
    ).resolves.toContain('does not belong');
    await expect(
      validateStudentOriginPendingAction(db, {
        action_type: 'approve_application',
        requested_by: 'student-a',
        params: { userId: 'student-a' },
      }),
    ).resolves.toContain('not available on the student surface');
    await expect(
      validateStudentOriginPendingAction(db, {
        action_type: 'schedule_exam',
        requested_by: 'student-a',
        params: { userId: 'student-a', email: 'alice@example.test', preferredDate: '2026-12-20' },
      }),
    ).resolves.toBeNull();
  });
});

// ── (4) Routing-truth table ─────────────────────────────────────────────────

describe('chat surface routing truth', () => {
  it('every named-agent surface resolves to the agent it names', () => {
    expect(findLabelEngineMismatches()).toEqual([]);
    for (const surface of CHAT_SURFACE_ROUTING) {
      if (surface.namedAgent) {
        expect(surface.engine, `${surface.surface} labeled ${surface.namedAgent}`).toBe(surface.namedAgent);
      }
    }
  });

  it('pins the Ellie surfaces to Ellie endpoints', () => {
    expect(getChatSurfaceRoute('student-ellie')).toMatchObject({
      namedAgent: 'ELLIE',
      engine: 'ELLIE',
      endpoint: '/api/learner/ellie',
    });
    expect(getChatSurfaceRoute('dev-studio-unified-ellie-ops')).toMatchObject({
      namedAgent: 'ELLIE',
      engine: 'ELLIE',
      endpoint: '/api/admin/ai-assistant',
    });
    expect(getChatSurfaceRoute('admin-ellie-assistant')).toMatchObject({
      namedAgent: 'ELLIE',
      engine: 'ELLIE',
      endpoint: '/api/admin/ai-assistant',
    });
    expect(getChatSurfaceRoute('dev-studio-unified-paris-platform')).toMatchObject({
      namedAgent: 'PARIS',
      engine: 'PARIS',
      endpoint: '/api/admin/dev-studio/chat',
    });
  });
});

// ── Approve endpoint: student-originated requests ───────────────────────────

const approveMocks = vi.hoisted(() => ({ client: vi.fn() }));
vi.mock('@/lib/admin/guards', () => ({ apiRequireAdmin: async () => ({ id: 'admin-1' }) }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: approveMocks.client }));

describe('approve endpoint resolves student-originated Ellie requests', () => {
  it('an admin approval executes a validated student-staged exam request through the governed executor', async () => {
    const { POST } = await import('@/apps/admin/app/api/admin/ai-assistant/approve/route');
    const examInserts: Row[] = [];
    let pendingStatus = 'pending';

    const scheduled=vi.fn(async()=>({data:'schedule-1',error:null}));
    approveMocks.client.mockResolvedValue({
      rpc:scheduled,
      from(table: string) {
        if (table === 'exam_authorizations') {
          const query:any={select:()=>query,eq:()=>query,maybeSingle:async()=>({data:{id:'authorization-1',user_id:'student-a'}})};return query;
        }
        if (table === 'exam_bookings') {
          return {
            insert: (row: Row) => {
              examInserts.push(row);
              return {
                select: () => ({
                  single: async () => ({ data: { id: 'booking-1', confirmation_code: 'CONF-1' }, error: null }),
                }),
              };
            },
          };
        }
        if (table === 'audit_logs') {
          return { insert: () => Promise.resolve({ error: null }) };
        }
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { email: 'alice@example.test' }, error: null }),
              }),
            }),
          };
        }
        // ellie_pending_actions
        const filters = new Map<string, string>();
        let patch: Row | null = null;
        const pendingRow = {
          id: 'act-1',
          action_type: 'schedule_exam',
          label: 'Schedule EPA 608 exam — 2026-12-20',
          params: {
            userId: 'student-a',
            firstName: 'Alice',
            lastName: 'Alvarez',
            email: 'alice@example.test',
            examType: 'EPA 608',
            authorizationId:'authorization-1',
            preferredDate: '2027-01-05',
          },
          requested_by: 'student-a',
          session_id: 'student:learner-1',
          student_origin_verified: true,
          status: 'pending',
          created_at: new Date().toISOString(),
        };
        const chain: Record<string, unknown> = {
          select: () => chain,
          update: (next: Row) => {
            patch = next;
            return chain;
          },
          eq: (key: string, value: string) => {
            filters.set(key, value);
            return chain;
          },
          like: (key: string, value: string) => {
            filters.set(key, value);
            return chain;
          },
          single: async () => {
            // The admin's own-row load misses (requested_by is the student);
            // the student-origin load hits.
            if (filters.get('requested_by') === 'admin-1') {
              return { data: null, error: { message: 'not found' } };
            }
            return { data: pendingRow, error: null };
          },
          maybeSingle: async () => {
            if (pendingStatus !== 'pending') return { data: null, error: null };
            pendingStatus = (patch as Row | null)?.status as string;
            return { data: { id: 'act-1' }, error: null };
          },
          then: (resolve: (value: unknown) => unknown) => {
            if (patch) pendingStatus = (patch as Row).status as string;
            return resolve({ error: null });
          },
        };
        return chain;
      },
    });

    const response = await POST(
      new NextRequest('https://admin.example.test/api/admin/ai-assistant/approve', {
        method: 'POST',
        body: JSON.stringify({ decision: 'approve', actionId: 'act-1' }),
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ ok: true, status: 'executed' });
    expect(examInserts).toHaveLength(0);
    expect(scheduled).toHaveBeenCalledWith('schedule_verified_exam',expect.objectContaining({p_auth_id:'authorization-1',p_date:'2027-01-05'}));
    expect(pendingStatus).toBe('executed');
  });
});

describe('Ellie request integrity', () => {
  it('keeps schedule questions and negative requests read-only', async () => {
    const { db } = makeFakeDb(seed());
    const ctx = await buildStudentEllieContext(db, 'student-a');
    expect(detectStudentEllieAction("What's my exam schedule?", ctx)).toBeNull();
    expect(detectStudentEllieAction("Don't request my certificate", ctx)).toBeNull();
  });

  it('accepts leap days and rejects nonexistent dates at staging and approval', async () => {
    const { db } = makeFakeDb(seed());
    const ctx = await buildStudentEllieContext(db, 'student-a');
    expect(detectStudentEllieAction('Book my EPA 608 exam on 2028-02-29', ctx)).toHaveProperty('action');
    expect(detectStudentEllieAction('Book my EPA 608 exam on 2027-02-29', ctx)).toHaveProperty('refusal');
    await expect(validateStudentOriginPendingAction(db, {
      action_type: 'schedule_exam', requested_by: 'student-a',
      params: { userId: 'student-a', email: 'alice@example.test', preferredDate: '2026-02-30' },
    })).resolves.toContain('invalid calendar date');
  });

  it('records a server origin when staging a request', async () => {
    const { db, calls } = makeFakeDb(seed());
    await handleStudentEllieMessage({ db, studentId:'student-a', message:'Schedule my EPA 608 exam on 2028-02-29',
      generateReply: async () => '' });
    expect(calls.find(c => c.table === 'ellie_pending_actions' && c.op === 'insert')?.payload)
      .toMatchObject({ student_origin_verified:true, requested_by:'student-a' });
  });
});
