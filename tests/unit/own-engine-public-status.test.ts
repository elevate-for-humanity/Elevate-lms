import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  publicLegacyProviderEvidence,
  publicLegacyProviderLifecycle,
  type LegacyProviderLifecycle,
} from '@/lib/devstudio/own-engine/public-lifecycle';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), limit: vi.fn(), permission: vi.fn(), db: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: mocks.limit }));
vi.mock('@/lib/devstudio/api-auth', () => ({ apiRequireDevStudio: mocks.auth }));
vi.mock('@/lib/rbac/role-matrix', () => ({ hasPermission: mocks.permission, normalizeRoles: (roles: string[]) => roles }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: mocks.db }));

import { GET as taskGet } from '../../apps/admin/app/api/admin/dev-studio/tasks/[id]/route';

beforeEach(() => {
  vi.resetAllMocks();
  // The legacy opt-in env value is inert after the OwnEngine removal.
  vi.stubEnv('PARIS_REPAIR_ENGINE', 'openhands');
  mocks.limit.mockResolvedValue(null);
  mocks.auth.mockResolvedValue({ userId: 'owner', effectiveRoles: ['admin'] });
  mocks.permission.mockReturnValue(true);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('rejects unexpected scalar shapes and never publishes provider error details', () => {
  const result = publicLegacyProviderLifecycle({
    status: 'unexpected', conversationId: { session_api_key: 'DO_NOT_PUBLISH' },
    repository: 'https://provider.example.test/?token=DO_NOT_PUBLISH', branch: { token: 'DO_NOT_PUBLISH' },
    sandboxStatus: { token: 'DO_NOT_PUBLISH' }, executionStatus: 'finished?token=DO_NOT_PUBLISH',
    prNumbers: [1, -1, 1.5, '2'], error: 'DO_NOT_PUBLISH', raw: { session_api_key: 'DO_NOT_PUBLISH' },
  } as unknown as LegacyProviderLifecycle);
  expect(result).toMatchObject({ status: 'failed', conversationId: null, repository: null, branch: null,
    sandboxStatus: null, executionStatus: null, prNumbers: [1], error: 'The retired provider reported an error.' });
  expect(JSON.stringify(result)).not.toContain('DO_NOT_PUBLISH');
});

it('legacy task details omit raw provider data in tasks and step arrays while retaining the original history', async () => {
  const marker = 'DO_NOT_PUBLISH_LEGACY_SESSION';
  const lifecycle = Object.freeze({ status: 'completed', conversationId: 'conversation-1',
    raw: Object.freeze({ session_api_key: marker, unexpected: marker }) });
  const task = Object.freeze({ id: 'owned-task', tool_name: 'openhands.execute', status: 'running',
    requires_approval: false, approval_status: 'not_required', result: { lifecycle } });
  const steps = [Object.freeze({ id: 'original-step', output_json: { lifecycle } })];
  mocks.db.mockResolvedValue({ from: (table: string) => {
    const query = {
      select: () => query, eq: () => query, order: () => query, limit: () => query,
      maybeSingle: async () => ({ data: task, error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: table === 'ai_task_steps' ? steps : [], error: null }).then(resolve),
    };
    return query;
  } });
  const response = await taskGet(new NextRequest('https://admin.example.test/tasks/owned-task'),
    { params: Promise.resolve({ id: 'owned-task' }) });
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(body.task).toMatchObject({ status: 'running', requires_approval: false, approval_status: 'not_required' });
  expect(body.steps[0].id).toBe('original-step');
  expect(JSON.stringify(body)).not.toContain(marker);
  expect(lifecycle.raw.session_api_key).toBe(marker);
  expect(publicLegacyProviderEvidence({ results: [{ session_api_key: marker }] }))
    .toEqual({ results: [{ session_api_key: '[REDACTED]' }] });
});
