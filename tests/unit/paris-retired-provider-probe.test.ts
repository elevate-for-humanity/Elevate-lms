import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resolveOwnEngineCorrelationId } from '@/lib/devstudio/own-engine/correlation';
import { retiredProbeTestStatus } from '@/lib/devstudio/own-engine/probe-status';

// Preserve historical correlation and receipt interpretation after retirement.

it('keeps a supplied correlation id and generates a fresh UUID when missing', () => {
  expect(resolveOwnEngineCorrelationId('  abc-123  ')).toBe('abc-123');
  const generated = resolveOwnEngineCorrelationId(null);
  expect(generated).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  expect(resolveOwnEngineCorrelationId('')).not.toBe(generated);
  expect(resolveOwnEngineCorrelationId(undefined)).not.toBe(generated);
});

it('maps only a verified probe to test_status ok', () => {
  expect(retiredProbeTestStatus({ verified: true, status: 'read_authorization_verified' })).toBe('ok');
  for (const status of [
    'not_configured',
    'origin_not_verified',
    'authorization_failed',
    'provider_http_failure',
    'provider_request_failed',
    'configuration_unavailable',
  ]) {
    expect(retiredProbeTestStatus({ verified: false, status })).toBe('error');
  }
});

const h = vi.hoisted(() => ({ update: vi.fn(), eq: vi.fn() }));
vi.mock('@/lib/health/service-health', () => ({
  getRuntimeReadiness: () => ({ commit: 'a'.repeat(40), revision: 'admin-fixture' }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    from: () => ({ update: h.update }),
  }),
}));
import { probeAndRecordRetiredProviderReadiness, recordRetiredProviderProbeResult } from '@/lib/devstudio/paris-retired-provider-readiness';

beforeEach(() => {
  h.update.mockReset();
  h.eq.mockReset();
  h.update.mockReturnValue({ eq: h.eq });
  h.eq.mockResolvedValue({ error: null });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ items: [{ id: 'private-task' }] })),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it('retirement does not overwrite the last actual credential test or contact the provider', async () => {
  const result = await probeAndRecordRetiredProviderReadiness();
  expect(result).toMatchObject({ verified: false, status: 'retired', retired: true,
    probeRecorded: false, probeTestStatus: 'not_tested', credentialRead: false, providerRequestMade: false });
  expect(h.update).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('retains the explicit historical receipt writer without changing the encrypted value', async () => {
  expect(await recordRetiredProviderProbeResult({ verified: true, status: 'read_authorization_verified' }))
    .toEqual({ recorded: true, testStatus: 'ok' });
  expect(h.update).toHaveBeenCalledOnce();
  expect(h.update.mock.calls[0][0]).toEqual({ test_status: 'ok', last_tested: expect.any(String) });
  expect(h.eq).toHaveBeenCalledWith('key', 'OPENHANDS_API_KEY');
  expect(fetch).not.toHaveBeenCalled();
});

it('explicit historical receipt failures remain visible', async () => {
  h.eq.mockResolvedValueOnce({ error: { message: 'db down' } });
  expect(await recordRetiredProviderProbeResult({ verified: false, status: 'authorization_failed' }))
    .toEqual({ recorded: false, testStatus: 'error' });
  expect(fetch).not.toHaveBeenCalled();
});
