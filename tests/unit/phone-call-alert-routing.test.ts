import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { phoneRoutingDatabase } from '../fixtures/phone-routing-database';
const mock = vi.hoisted(() => ({ admin: vi.fn(), wake: vi.fn(), push: vi.fn() }));
vi.mock('@/lib/secrets', () => ({ hydrateProcessEnv: vi.fn(async () => {}) }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: mock.admin }));
vi.mock('@/lib/phone/call-wake', () => ({ sendCallWakePush: mock.wake }));
vi.mock('@/lib/notifications/push-service', () => ({ PushNotificationService: class { sendToUserWithDatabase = mock.push; } }));
import { POST } from '@/apps/admin/app/api/internal/phone/call-alert/route';

const system = '11111111-1111-4111-a111-111111111111';
const token = 'routing-fixture-token-never-a-real-credential';
const assigned = { id: 'operator', workspace_id: 'platform', extension: '100', enabled: true, profile_id: 'owner', ring_mode: 'ring' };
function fixture(extensions = [assigned]) {
  const state = phoneRoutingDatabase({
    phone_systems: [{ id: system, status: 'active', admin_extension: '100' }],
    communication_workspaces: [{ id: 'platform', phone_system_id: system }, { id: 'team', phone_system_id: system }, { id: 'foreign', phone_system_id: 'other-system' }],
    communication_extensions: extensions,
  });
  mock.admin.mockResolvedValue(state.db);
  return state;
}
function request(authenticated = true) {
  return new Request('https://fixture.invalid/api/internal/phone/call-alert', {
    method: 'POST', headers: authenticated ? { Authorization: 'Bearer ' + token } : {},
    body: JSON.stringify({ id: system, extension: '0', caller: 'unknown', createdAt: new Date().toISOString() }),
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('PBX_PROVISIONING_TOKEN', token);
  vi.stubEnv('PBX_PHONE_SYSTEM_ID', system);
  vi.stubEnv('ELEVATE_RUNTIME_CONFIG_PROVIDER', 'google-secret-manager');
  mock.wake.mockResolvedValue({ sent: true, reason: 'sent', acceptedDeviceCount: 1 });
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('private call alert recipient routing', () => {
  it('maps operator zero to its configured extension across multiple workspaces', async () => {
    const { writes } = fixture();
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ alerted: true, acceptedDeviceCount: 1 });
    expect(mock.wake).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'operator', profile_id: 'owner' }), expect.objectContaining({ extension: '100' }), expect.any(Function));
    expect(writes).toEqual([]);
  });

  it('rejects ambiguous enabled operator assignments before sending a wake', async () => {
    fixture([assigned, { ...assigned, id: 'duplicate', workspace_id: 'team', profile_id: 'other-owner' }]);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await POST(request())).status).toBe(503);
    expect(mock.wake).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('phone_call_wake_failed', { reason: 'extension_lookup_unavailable' });
  });

  it.each([
    { ...assigned, enabled: false },
    { ...assigned, workspace_id: 'foreign' },
    { ...assigned, profile_id: null },
  ])('does not wake a disabled, foreign or unassigned recipient %#', async row => {
    fixture([row as typeof assigned]);
    const response = await POST(request());
    expect(await response.json()).toEqual({ alerted: false, reason: 'no_recipient' });
    expect(mock.wake).not.toHaveBeenCalled();
  });

  it('retains PBX authentication before reading recipient data', async () => {
    expect((await POST(request(false))).status).toBe(401);
    expect(mock.admin).not.toHaveBeenCalled();
    expect(mock.wake).not.toHaveBeenCalled();
  });

  it('never logs arbitrary database or credential error details', async () => {
    mock.admin.mockRejectedValueOnce(new Error('private database details ' + token));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await POST(request())).status).toBe(503);
    expect(log).toHaveBeenCalledWith('phone_call_wake_failed', { reason: 'unexpected_failure' });
    expect(JSON.stringify(log.mock.calls)).not.toContain(token);
    expect(JSON.stringify(log.mock.calls)).not.toContain('private database details');
  });
});
