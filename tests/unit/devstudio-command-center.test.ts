import { describe, expect, it, vi } from 'vitest';
import { buildCommandCenterSnapshot, countActiveStudioAgents, loadActiveStudioAgentIds, resolveStudioAgentActivityScope } from '@/lib/devstudio/os/command-center';

vi.mock('@/lib/devstudio/github-token', () => ({ getGitHubTokenCandidates: async () => [] }));

function mockDb(responses: Record<string, unknown>) {
  const from = (table: string) => {
    const result = responses[table] ?? { data: [], error: null, count: 0 };
    const chain = {
      select: () => chain,
      isDistinct: () => chain,
      eq: () => chain,
      in: () => chain,
      order: () => chain,
      limit: () => chain,
      then: (resolve: (value: unknown) => void) => resolve(result),
    };
    return chain;
  };
  return { from } as never;
}

describe('buildCommandCenterSnapshot', () => {
  it('returns snapshot shape with health flags', async () => {
    const db = mockDb({
      ai_tasks: { data: [], error: null, count: 2 },
      ai_agents: { data: [], error: null, count: 1 },
      ai_deployments: { data: [], error: null },
      dev_audit_logs: { data: [], error: null },
    });

    const snapshot = await buildCommandCenterSnapshot(db, {
      health: { hasGitHub: true, githubTokenValid: true, probes: { github: { status: 'completed' } }, supabaseUrlPresent: true, supabaseServiceKeyPresent: true },
      activityScope: { kind: 'global' },
    });

    expect(snapshot.health.website).toBe(true);
    expect(snapshot.health.database).toBe(true);
    expect(snapshot.activeTasks).toBe(2);
    expect(snapshot.activeAgents).toBe(1);
    expect(Array.isArray(snapshot.integrationPending)).toBe(true);
  });
});


it('scopes tenant admins, root actors and super admins from verified authority only', async () => {
  const ordinary = { id: 'actor-a', effectiveRoles: ['admin'] };
  expect(await resolveStudioAgentActivityScope(ordinary, async (actor) => {
    expect(actor).toBe('actor-a');
    return 'tenant-a';
  })).toEqual({ kind: 'tenant', tenantId: 'tenant-a' });
  expect(await resolveStudioAgentActivityScope(ordinary, async () => null))
    .toEqual({ kind: 'actor', actorId: 'actor-a' });
  expect(await resolveStudioAgentActivityScope({ id: 'owner', effectiveRoles: ['super_admin'] }, async () => {
    throw Error('Super admin must not depend on tenant lookup');
  })).toEqual({ kind: 'global' });
  await expect(resolveStudioAgentActivityScope(ordinary, async () => {
    throw Error('Tenant lookup is unavailable');
  })).rejects.toThrow(/unavailable/);
});

it('counts parent agents with scoped active tasks, never cached status or duplicated task totals', async () => {
  const base = { user_id: 'actor-a', tenant_id: 'tenant-a', status: 'running', tool_name: null as string | null };
  const tasks = [
    { ...base, agent_id: 'shared' },
    { ...base, agent_id: 'shared', status: 'planning' },
    { ...base, agent_id: 'other', tenant_id: 'tenant-b' },
    { ...base, agent_id: 'retired-only', tool_name: 'openhands.execute' },
    { ...base, agent_id: 'historical', status: 'failed' },
    { ...base, agent_id: 'own-root', tenant_id: null },
    { ...base, agent_id: 'another-root', tenant_id: null, user_id: 'actor-b' },
  ];
  const db = {
    from(table: string) {
      expect(table).toBe('ai_agents');
      return { select(columns: string, options: unknown) {
        expect(columns).toBe('id, active_tasks:ai_tasks!ai_tasks_agent_id_fkey!inner(id)');
        const { head } = options as { count: string; head: boolean };
        expect(options).toEqual({ count: 'exact', head });
        const filters: ((row: (typeof tasks)[number]) => boolean)[] = [];
        const chain = {
          isDistinct(path: string, tool: string) {
            expect([path, tool]).toEqual(['active_tasks.tool_name', 'openhands.execute']);
            filters.push(task => task.tool_name !== tool);
            return chain;
          },
          in(path: string, statuses: string[]) {
            expect(path).toBe('active_tasks.status');
            filters.push(task => statuses.includes(task.status));
            return chain;
          },
          eq(path: string, id: string) {
            expect(['active_tasks.tenant_id', 'active_tasks.user_id']).toContain(path);
            filters.push(task => path.endsWith('.tenant_id') ? task.tenant_id === id : task.user_id === id);
            return chain;
          },
          is(path: string, expected: null) {
            expect([path, expected]).toEqual(['active_tasks.tenant_id', null]);
            filters.push(task => task.tenant_id === null);
            return chain;
          },
          limit(value: number, opts: object) {
            expect([value, opts]).toEqual([1, { referencedTable: 'active_tasks' }]);
            return chain;
          },
          then(resolve: (value: object) => void) {
            const ids = new Set(tasks.filter(task => filters.every(filter => filter(task))).map(task => task.agent_id));
            resolve({ count: ids.size, data: head ? null : [...ids].map(id => ({ id })), error: null });
          },
        };
        return chain;
      } };
    },
  } as never;

  expect(await countActiveStudioAgents(db, { kind: 'tenant', tenantId: 'tenant-a' })).toBe(1);
  expect(await countActiveStudioAgents(db, { kind: 'actor', actorId: 'actor-a' })).toBe(1);
  expect(await countActiveStudioAgents(db, { kind: 'global' })).toBe(4);
  expect(await loadActiveStudioAgentIds(db, { kind: 'tenant', tenantId: 'tenant-a' })).toEqual(new Set(['shared']));
  expect(await loadActiveStudioAgentIds(db, { kind: 'actor', actorId: 'actor-a' })).toEqual(new Set(['own-root']));
  expect(await loadActiveStudioAgentIds(db, { kind: 'global' })).toEqual(new Set(['shared', 'other', 'own-root', 'another-root']));
});

it('reports unavailable activity rather than a fabricated zero', async () => {
  const db = { from: () => ({ select: () => ({ isDistinct() { return this; }, in: () => Promise.resolve({ count: null, error: { code: 'PGRST200' } }) }) }) } as never;
  await expect(countActiveStudioAgents(db, { kind: 'global' })).rejects.toThrow('STUDIO_AGENT_ACTIVITY_UNVERIFIED');
});

it('does not report incomplete or denied activity as idle', async () => {
  for (const result of [
    { data: [{ id: 'one' }], count: 2, error: null },
    { data: [{ id: 'one' }, { id: 'one' }], count: 2, error: null },
    { data: [{ id: null }], count: 1, error: null },
    { data: [], count: null, error: { code: 'PGRST200' } },
  ]) {
    const db = { from: () => ({ select: () => ({ isDistinct() { return this; }, in: () => ({ limit: () => Promise.resolve(result) }) }) }) } as never;
    expect(await loadActiveStudioAgentIds(db, { kind: 'global' })).toBeNull();
  }
  const none = { from: () => ({ select: () => ({ isDistinct() { return this; }, in: () => ({ limit: () => Promise.resolve({ data: [], count: 0, error: null }) }) }) }) } as never;
  expect(await loadActiveStudioAgentIds(none, { kind: 'global' })).toEqual(new Set());
});

it('keeps retired provider work out of operational counts and latest build while preserving untyped tasks', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  const requests: URL[] = [];
  const db = createClient('https://fixture.invalid', 'fixture-key', {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      requests.push(new URL(String(input)));
      return init?.method === 'HEAD'
        ? new Response(null, { headers: { 'Content-Range': '*/0' } })
        : Response.json([], { headers: { 'Content-Range': '*/0' } });
    } },
  });
  await buildCommandCenterSnapshot(db, { activityScope: { kind: 'global' } });
  const tasks = requests.filter(url => url.pathname.endsWith('/ai_tasks'));
  expect(tasks).toHaveLength(4);
  for (const url of tasks) expect(url.searchParams.get('tool_name')).toBe('isdistinct.openhands.execute');
  const agents = requests.find(url => url.pathname.endsWith('/ai_agents'));
  expect(agents?.searchParams.get('active_tasks.tool_name')).toBe('isdistinct.openhands.execute');
});

it.each([
  [true, 'completed', null, true],
  [false, 'completed', 'GITHUB_TOKEN_REJECTED', false],
  [false, 'timed_out', null, null],
  [false, 'completed', 'GITHUB_CREDENTIAL_CHECK_UNAVAILABLE_HTTP_503', null],
  [undefined, undefined, null, null],
])('uses repository read evidence independently of configured credentials (%s, %s, %s)', async (valid, status, error, expected) => {
  const snapshot = await buildCommandCenterSnapshot(mockDb({}), {
    health: { hasGitHub: true, supabaseUrlPresent: true, githubTokenValid: valid, githubAuthError: error, probes: { github: { status } } },
    activityScope: { kind: 'global' },
  });
  expect(snapshot.health.website).toBe(expected);
  expect(snapshot.integrationPending.some(label => label.startsWith('GitHub repository'))).toBe(expected !== true);
});
