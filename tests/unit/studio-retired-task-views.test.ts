import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { GET as getTasks } from '@/apps/admin/app/api/admin/dev-studio/tasks/route';
import { GET as getIntelligence } from '@/apps/admin/app/api/admin/dev-studio/intelligence/route';

const state = vi.hoisted(() => ({
  roles: ['admin'], tenant: null as string | null, db: undefined as unknown,
}));
vi.mock('@/lib/devstudio/api-auth', () => ({
  apiRequireDevStudio: async () => ({ id: 'operator', effectiveRoles: state.roles }),
}));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => state.db }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/devstudio/os/task-runner', () => ({ createAiTask: vi.fn() }));
vi.mock('@/lib/platform/resolve-tenant-for-user', () => ({
  resolveStudioActivityTenantIdForUser: async () => state.tenant,
  resolveTenantIdForUser: vi.fn(),
}));

const requests: URL[] = [];
beforeEach(() => {
  state.roles = ['admin'];
  state.tenant = null;
  requests.length = 0;
  state.db = createClient('https://fixture.invalid', 'fixture-key', {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      expect(init?.method ?? 'GET').toBe('GET');
      requests.push(new URL(String(input)));
      return Response.json([], {headers: {'Content-Range': '*/0'}});
    } },
  });
});
const taskList = (query: string) => getTasks(new NextRequest('https://studio.invalid/api/admin/dev-studio/tasks?' + query));
const taskQuery = () => requests.find(url => url.pathname.endsWith('/ai_tasks'))!.searchParams;

it('filters before limiting current tasks, keeping current course builds and untyped tasks', async () => {
  expect((await taskList('view=current&conversationId=conversation&limit=20')).ok).toBe(true);
  expect(taskQuery().get('tool_name')).toBe('isdistinct.openhands.execute');
  expect(taskQuery().get('conversation_id')).toBe('eq.conversation');
  expect(taskQuery().get('limit')).toBe('20');
  expect(requests.some(url => url.pathname.endsWith('/agentic_build_runs'))).toBe(true);
});

it.each([
  { roles: ['admin'], tenant: null, expectedTenant: 'is.null', expectedActor: 'eq.operator' },
  { roles: ['admin'], tenant: 'tenant-a', expectedTenant: 'eq.tenant-a', expectedActor: null },
  { roles: ['super_admin'], tenant: null, expectedTenant: null, expectedActor: null },
])('scopes retired history to verified authority ($roles, $tenant)', async ({ roles, tenant, expectedTenant, expectedActor }) => {
  state.roles = roles;
  state.tenant = tenant;
  expect((await taskList('view=openhands-history&limit=100&conversationId=conversation')).ok).toBe(true);
  expect(requests).toHaveLength(1);
  expect(taskQuery().get('tool_name')).toBe('eq.openhands.execute');
  expect(taskQuery().get('tenant_id')).toBe(expectedTenant);
  expect(taskQuery().get('user_id')).toBe(expectedActor);
  expect(taskQuery().get('conversation_id')).toBe('eq.conversation');
  expect(taskQuery().has('status')).toBe(false);
});

it('keeps the original all-task API and excludes retired failures from actionable intelligence', async () => {
  expect((await taskList('')).ok).toBe(true);
  expect(taskQuery().has('tool_name')).toBe(false);
  requests.length = 0;
  expect((await getIntelligence(new NextRequest('https://studio.invalid/intelligence'))).ok).toBe(true);
  expect(taskQuery().get('status')).toBe('eq.failed');
  expect(taskQuery().get('tool_name')).toBe('isdistinct.openhands.execute');
});
