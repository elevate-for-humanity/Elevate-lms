import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { GET as getTasks } from '@/apps/admin/app/api/admin/dev-studio/tasks/route';
import { GET as getIntelligence } from '@/apps/admin/app/api/admin/dev-studio/intelligence/route';
import { POST as approveTaskRequest } from '@/apps/admin/app/api/admin/dev-studio/tasks/[id]/approve/route';
import { approveTask } from '@/lib/devstudio/os/task-runner';

const state = vi.hoisted(() => ({
  roles: ['admin'], actor: 'operator', tenant: null as string | null, tenantLookupError: false, db: undefined as unknown,
}));
vi.mock('@/lib/devstudio/api-auth', () => ({
  apiRequireDevStudio: async () => ({ id: state.actor, effectiveRoles: state.roles }),
}));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => state.db }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/devstudio/os/task-runner', () => ({ createAiTask: vi.fn(), approveTask: vi.fn() }));
vi.mock('@/lib/platform/resolve-tenant-for-user', () => ({
  resolveStudioActivityTenantIdForUser: async () => {
    if (state.tenantLookupError) throw new Error('STUDIO_AGENT_TENANT_UNVERIFIED');
    return state.tenant;
  },
  resolveTenantIdForUser: async () => state.tenant,
}));

const requests: URL[] = [];
beforeEach(() => {
  state.roles = ['admin'];
  state.actor = 'operator';
  state.tenantLookupError = false;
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

it.each([
  ['OPENHANDS_APPROVAL_RECEIPT_OR_OWNER_MISMATCH', 403],
  ['OPENHANDS_PROVIDER_RETIRED', 409],
] as const)('returns the expected approval response for %s without reading back a task', async (reason, status) => {
  vi.mocked(approveTask).mockRejectedValueOnce(new Error(reason));
  const request = new NextRequest('https://studio.invalid/api/admin/dev-studio/tasks/task/approve', { method: 'POST' });
  const response = await approveTaskRequest(request, { params: Promise.resolve({ id: 'task' }) });
  expect(response.status).toBe(status);
  const body = await response.json();
  expect(body.error).toBeTruthy();
  if (status === 403) expect(body.error).not.toMatch(/openhands|provider|receipt/i);
  expect(requests).toHaveLength(0);
});

it('reports the policy-granted automatic approval for a PARIS corrective repair instead of a human decision', async () => {
  const autoApproval = {
    decision: 'auto_approved',
    policy: 'paris-corrective-repair-auto-approval-v1',
    basis: 'provider-confirmation-wait',
    approvalReason: 'OpenHands is waiting for confirmation. Elevate retains approval authority.',
    taskId: 'task',
    correlationId: 'paris-repair:11111111-1111-4111-8111-111111111111:attempt:1',
    decidedAt: '2026-12-10T00:00:00.000Z',
  };
  vi.mocked(approveTask).mockResolvedValueOnce({ mode: 'auto_approved', autoApproval });
  const request = new NextRequest('https://studio.invalid/api/admin/dev-studio/tasks/task/approve', { method: 'POST' });
  const response = await approveTaskRequest(request, { params: Promise.resolve({ id: 'task' }) });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.approved).toBe(true);
  expect(body.approval).toBe('automatic');
  expect(body.autoApproval).toEqual(autoApproval);
});

it.each([
  ['open', 'not.in'],
  ['closed', 'in'],
])('filters both sources before limiting the %s queue', async (queue, operator) => {
  expect((await taskList('view=current&queue=' + queue + '&limit=8')).ok).toBe(true);
  expect(taskQuery().get('status')).toBe(operator + '.(completed,cancelled,canceled)');
  expect(taskQuery().get('user_id')).toBe('eq.operator');
  expect(taskQuery().get('tenant_id')).toBe('is.null');
  const builds = requests.find(url => url.pathname.endsWith('/agentic_build_runs'))!;
  expect(builds.searchParams.get('status')).toBe(operator + '.(completed,canceled)');
  expect(builds.searchParams.get('limit')).toBe('8');
});

it('filters before limiting current tasks, keeping current course builds and untyped tasks', async () => {
  expect((await taskList('view=current&conversationId=conversation&limit=20')).ok).toBe(true);
  expect(taskQuery().get('tool_name')).toBe('isdistinct.openhands.execute');
  expect(taskQuery().get('conversation_id')).toBe('eq.conversation');
  expect(taskQuery().get('limit')).toBe('20');
  expect(requests.some(url => url.pathname.endsWith('/agentic_build_runs'))).toBe(true);
});

it.each([
  { roles: ['admin'], tenant: null, expectedTenant: 'is.null', expectedActor: 'eq.operator' },
  { roles: ['super_admin'], tenant: null, expectedTenant: null, expectedActor: null },
])('scopes retired history to verified authority ($roles, $tenant)', async ({ roles, tenant, expectedTenant, expectedActor }) => {
  state.roles = roles;
  state.tenant = tenant;
  expect((await taskList('view=openhands-history&limit=100&conversationId=conversation')).ok).toBe(true);
  expect(requests).toHaveLength(1);
  expect(taskQuery().get('tool_name')).toBe('eq.openhands.execute');
  expect(taskQuery().get('tenant_id')).toBe(expectedTenant);
  expect(taskQuery().get('user_id')).toBe(expectedActor);
  expect(taskQuery().has('or')).toBe(false);
  expect(taskQuery().get('conversation_id')).toBe('eq.conversation');
  expect(taskQuery().has('status')).toBe(false);
});

it('combines the verified tenant with only the authenticated operator’s personal receipts in a single history query', async () => {
  state.tenant = 'tenant-a';
  const response = await taskList('view=openhands-history&tenantId=tenant-b&userId=another-operator&limit=2');
  expect(response.ok).toBe(true);
  expect(requests).toHaveLength(1);
  const query = taskQuery();
  expect(query.getAll('or')).toEqual(['(tenant_id.eq."tenant-a",and(tenant_id.is.null,user_id.eq."operator"))']);
  expect(query.has('tenant_id')).toBe(false);
  expect(query.has('user_id')).toBe(false);
  expect(query.get('tool_name')).toBe('eq.openhands.execute');
  expect(query.get('order')).toBe('created_at.desc');
  expect(query.get('limit')).toBe('2');
});

it('fails closed before querying receipts when actor or tenant authority cannot be verified', async () => {
  state.tenantLookupError = true;
  expect((await taskList('view=openhands-history')).status).toBe(500);
  expect(requests).toHaveLength(0);
  state.tenantLookupError = false;
  state.actor = '';
  expect((await taskList('view=openhands-history')).status).toBe(500);
  expect(requests).toHaveLength(0);
});

it('keeps the original all-task API and excludes retired failures from actionable intelligence', async () => {
  expect((await taskList('')).ok).toBe(true);
  expect(taskQuery().has('tool_name')).toBe(false);
  requests.length = 0;
  expect((await getIntelligence(new NextRequest('https://studio.invalid/intelligence'))).ok).toBe(true);
  expect(taskQuery().get('status')).toBe('eq.failed');
  expect(taskQuery().get('tool_name')).toBe('isdistinct.openhands.execute');
});
