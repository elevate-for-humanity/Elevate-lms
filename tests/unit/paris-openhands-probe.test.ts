import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resolveOpenHandsCorrelationId } from '@/lib/devstudio/openhands/correlation';
import { openHandsProbeTestStatus } from '@/lib/devstudio/openhands/probe-status';

// Preserve historical correlation and receipt interpretation after retirement.

it('keeps a supplied correlation id and generates a fresh UUID when missing', () => {
  expect(resolveOpenHandsCorrelationId('  abc-123  ')).toBe('abc-123');
  const generated = resolveOpenHandsCorrelationId(null);
  expect(generated).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  expect(resolveOpenHandsCorrelationId('')).not.toBe(generated);
  expect(resolveOpenHandsCorrelationId(undefined)).not.toBe(generated);
});

it('maps only a verified probe to test_status ok', () => {
  expect(openHandsProbeTestStatus({ verified: true, status: 'read_authorization_verified' })).toBe('ok');
  for (const status of [
    'not_configured',
    'origin_not_verified',
    'authorization_failed',
    'provider_http_failure',
    'provider_request_failed',
    'configuration_unavailable',
  ]) {
    expect(openHandsProbeTestStatus({ verified: false, status })).toBe('error');
  }
});

const h = vi.hoisted(() => ({ config: vi.fn(), update: vi.fn(), eq: vi.fn() }));
vi.mock('@/lib/devstudio/openhands/client', () => ({ getHydratedOpenHandsConfig: h.config }));
vi.mock('@/lib/health/service-health', () => ({
  getRuntimeReadiness: () => ({ commit: 'a'.repeat(40), revision: 'admin-fixture' }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    from: () => ({ update: h.update }),
  }),
}));
import { probeAndRecordOpenHandsReadiness, recordOpenHandsProbeResult } from '@/lib/devstudio/paris-openhands-readiness';

beforeEach(() => {
  h.config.mockReset();
  h.config.mockResolvedValue({
    apiKey: 'private-fixture-key',
    origin: 'https://app.all-hands.dev',
    configuredRepository: 'elevate-for-humanity/Elevate-lms',
  });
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
  const result = await probeAndRecordOpenHandsReadiness();
  expect(result).toMatchObject({ verified: false, status: 'retired', retired: true,
    probeRecorded: false, probeTestStatus: 'not_tested', credentialRead: false, providerRequestMade: false });
  expect(h.config).not.toHaveBeenCalled();
  expect(h.update).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('retains the explicit historical receipt writer without changing the encrypted value', async () => {
  expect(await recordOpenHandsProbeResult({ verified: true, status: 'read_authorization_verified' }))
    .toEqual({ recorded: true, testStatus: 'ok' });
  expect(h.update).toHaveBeenCalledOnce();
  expect(h.update.mock.calls[0][0]).toEqual({ test_status: 'ok', last_tested: expect.any(String) });
  expect(h.eq).toHaveBeenCalledWith('key', 'OPENHANDS_API_KEY');
  expect(fetch).not.toHaveBeenCalled();
});

it('explicit historical receipt failures remain visible', async () => {
  h.eq.mockResolvedValueOnce({ error: { message: 'db down' } });
  expect(await recordOpenHandsProbeResult({ verified: false, status: 'authorization_failed' }))
    .toEqual({ recorded: false, testStatus: 'error' });
  expect(fetch).not.toHaveBeenCalled();
});
