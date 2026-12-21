// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { HvacSimulationRequest } from '@/lib/lms/hvac-simulation-types';

type Row = Record<string, unknown>;
const m = vi.hoisted(() => ({
  user: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' } as { id: string } | null,
  access: vi.fn(),
  capacity: 'learner' as 'learner' | 'instructor' | 'denied',
  rate: vi.fn(),
  client: vi.fn(),
  admin: vi.fn(),
  rows: [] as Row[],
  lesson: null as Row | null,
  sessionReady: true,
  writes: [] as { table: string; mode: string; values: Row }[],
}));

vi.mock('@/lib/lms/hvac-access-mode', () => ({
  getHvacAccessMode: async () => ({
    mode: m.capacity,
    licenseReference: m.capacity === 'instructor' ? 'licensed' : null,
  }),
}));
vi.mock('@/lib/auth/requireAuth', () => ({
  requireAuth: async () => ({ user: m.user, error: null }),
}));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: m.rate }));
vi.mock('@/lib/supabase/server', () => ({ createClient: m.client }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: m.admin }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));
vi.mock('@/lib/lms/access-control', () => ({
  assertLessonAccess: m.access,
  accessErrorResponse: (error: unknown) => ({
    status: error instanceof Error && error.message === 'LESSON_NOT_FOUND' ? 404 : 403,
    body: { error: 'Lesson access denied' },
  }),
}));

import { GET, POST } from '@/apps/lms/app/api/learner/hvac-simulations/route';

const courseId = 'd48c61c4-8880-4d9d-9ab5-fab4dd51b201';
const lessonId = 'ee8c4e3a-b1c6-51bf-acd5-2836c8b16e56';
const labId = 'hvac-3d:condenser-lab:v1';
const chapterLessonId = 'f1d32b7f-7cd4-44c4-9858-6b756ef21b89';
const url = 'https://app.elevateforhumanity.org/api/learner/hvac-simulations';

function matches(row: Row, filters: [string, unknown][]) {
  return filters.every(([column, value]) => {
    const [field, key] = column.split('->>');
    if (key) return String((row[field] as Row)?.[key]) === String(value);
    return row[field] === value;
  });
}

function database() {
  return {
    rpc: vi.fn(async (name: string) => {
      if (name === 'hvac_simulation_session_ready') return { data: m.sessionReady, error: null };
      return { data: null, error: { message: `Unexpected rpc ${name}` } };
    }),
    from(table: string) {
      let mode = 'read';
      let values: Row = {};
      const filters: [string, unknown][] = [];
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return query;
        },
        in: (column: string, ids: string[]) => ({
          data: m.rows.filter(
            (row) => matches(row, filters) && ids.includes(String(row[column])),
          ),
          error: null,
        }),
        insert: (input: Row) => {
          mode = 'insert';
          values = input;
          return query;
        },
        update: (input: Row) => {
          mode = 'update';
          values = input;
          return query;
        },
        async maybeSingle() {
          if (mode === 'read') {
            const row =
              table === 'course_lessons'
                ? m.lesson
                : m.rows.find((entry) => matches(entry, filters));
            return {
              data: row && matches(row, filters) ? structuredClone(row) : null,
              error: null,
            };
          }
          m.writes.push({ table, mode, values: structuredClone(values) });
          if (mode === 'insert') {
            const row = { id: randomUUID(), ...structuredClone(values) };
            m.rows.push(row);
            return { data: structuredClone(row), error: null };
          }
          const index = m.rows.findIndex((row) => matches(row, filters));
          if (index < 0) return { data: null, error: null };
          m.rows[index] = { ...m.rows[index], ...structuredClone(values) };
          return { data: structuredClone(m.rows[index]), error: null };
        },
      };
      return query;
    },
  };
}

function get(query: Record<string, string> = { courseId, lessonId }) {
  return GET(new NextRequest(`${url}?${new URLSearchParams(query)}`));
}

function request(
  action: HvacSimulationRequest['action'],
  expectedRevision: number,
  overrides: Record<string, unknown> = {},
) {
  return {
    courseId,
    lessonId,
    simulationId: labId,
    expectedRevision,
    requestId: randomUUID(),
    action,
    ...overrides,
  };
}

function post(body: unknown) {
  return POST(
    new NextRequest(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

const identifyOrder = [
  'compressor',
  'fan-motor',
  'capacitor',
  'contactor',
  'condenser-coil',
  'refrigerant-lines',
  'service-valves',
];

async function playToEnd(revisionStart = 0) {
  const actions: HvacSimulationRequest['action'][] = [
    ...identifyOrder.map((hotspotId) => ({ type: 'hotspot', hotspotId }) as const),
    { type: 'attach-gauge', hoseId: 'low-side', valveId: 'suction-service-valve' },
    { type: 'attach-gauge', hoseId: 'high-side', valveId: 'liquid-service-valve' },
    { type: 'measure', componentId: 'capacitor', step: 'discharge' },
    { type: 'measure', componentId: 'capacitor', step: 'set-meter' },
    { type: 'measure', componentId: 'capacitor', step: 'probe' },
    { type: 'measure', componentId: 'capacitor', step: 'verdict', verdict: 'replace' },
  ];
  let last: Response | null = null;
  for (const [index, action] of actions.entries()) {
    last = await post(request(action, revisionStart + index));
    expect(last.status).toBe(200);
  }
  return last!;
}

beforeEach(() => {
  vi.clearAllMocks();
  m.user = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
  m.capacity = 'learner';
  m.access.mockResolvedValue(undefined);
  m.rate.mockResolvedValue(null);
  m.sessionReady = true;
  m.rows = [];
  m.writes = [];
  m.lesson = { id: lessonId, course_id: courseId, slug: 'how-hvac-systems-work', is_published: true };
  m.client.mockResolvedValue(database());
  m.admin.mockResolvedValue(database());
});

describe('Tier-2 3D lab over the simulations API', () => {
  it('serves the lab view for the pilot lesson with no saved progress', async () => {
    const response = await get();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.lab.id).toBe(labId);
    expect(body.lab.phase).toBe('identify');
    expect(body.lab.prompt).toEqual({ label: 'Compressor' });
    expect(body.progress).toMatchObject({ revision: 0, attemptCount: 0, mastered: false });
  });

  it('scores a hotspot action on the server and persists it as a simulation row', async () => {
    const response = await post(request({ type: 'hotspot', hotspotId: 'compressor' }, 0));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.lab.identifiedCount).toBe(1);
    expect(body.progress.revision).toBe(1);
    expect(m.rows).toHaveLength(1);
    expect(m.rows[0]).toMatchObject({
      course_id: courseId,
      lesson_id: lessonId,
      interaction_id: labId,
      interaction_type: 'simulation',
      completed: false,
    });
  });

  it('deducts for a wrong component pick through the API', async () => {
    const response = await post(request({ type: 'hotspot', hotspotId: 'capacitor' }, 0));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.lab.identifiedCount).toBe(0);
    expect(body.lab.feedback.kind).toBe('retry');
    const saved = m.rows[0]?.answers as { events: unknown[] };
    expect(saved.events).toHaveLength(1);
  });

  it('completes a full clean run and saves mastery with a score of 100', async () => {
    const response = await playToEnd();
    const body = await response.json();
    expect(body.lab.finished).toBe(true);
    expect(body.lab.passed).toBe(true);
    expect(body.lab.score).toBe(100);
    expect(body.progress.mastered).toBe(true);
    expect(body.progress.bestScore).toBe(100);
    expect(m.rows[0]).toMatchObject({ completed: true, score: 100, attempts: 1 });
  });

  it('rejects a mismatched simulation id, a stale revision, and panel-simulation actions', async () => {
    const mismatch = await post(
      request({ type: 'hotspot', hotspotId: 'compressor' }, 0, {
        simulationId: 'hvac-sim:chapter-01:v1',
      }),
    );
    expect(mismatch.status).toBe(400);
    expect((await mismatch.json()).code).toBe('SIMULATION_MISMATCH');

    const stale = await post(request({ type: 'hotspot', hotspotId: 'compressor' }, 4));
    expect(stale.status).toBe(409);
    expect((await stale.json()).code).toBe('REVISION_CONFLICT');

    const panelAction = await post(request({ type: 'observe' }, 0));
    expect(panelAction.status).toBe(400);
    expect((await panelAction.json()).code).toBe('INVALID_ACTION');
  });

  it('supports restarting an attempt while keeping the best score', async () => {
    await playToEnd();
    const reset = await post(
      request({ type: 'reset' }, identifyOrder.length + 6),
    );
    expect(reset.status).toBe(200);
    const body = await reset.json();
    expect(body.lab.phase).toBe('identify');
    expect(body.lab.finished).toBe(false);
    expect(body.progress.attemptCount).toBe(2);
    expect(body.progress.bestScore).toBe(100);
    expect(body.progress.mastered).toBe(true);
  });

  it('still serves the chapter panel simulation for chapter lessons', async () => {
    m.lesson = {
      id: chapterLessonId,
      course_id: courseId,
      slug: 'hvac-orientation',
      is_published: true,
    };
    const response = await get({ courseId, lessonId: chapterLessonId });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.simulation.id).toBe('hvac-sim:chapter-01:v1');
    expect(body.lab).toBeUndefined();
  });
});
