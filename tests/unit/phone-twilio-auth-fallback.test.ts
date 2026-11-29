import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/secrets', () => ({ hydrateProcessEnv: vi.fn(async () => {}) }));
import { probePhoneReadiness } from '@/lib/phone/readiness-probe';
import { sendTwilioMessage } from '@/lib/phone/twilio';

const account = 'AC' + 'a'.repeat(32);
const apiKeySid = 'SK' + 'c'.repeat(32);
const apiKeySecret = 'test-api-key-secret';
const authToken = 'test-auth-token';
const messageSid = 'SM' + 'b'.repeat(32);

const basic = (user: string, secret: string) =>
  'Basic ' + Buffer.from(`${user}:${secret}`).toString('base64');
const apiKeyAuth = basic(apiKeySid, apiKeySecret);
const tokenAuth = basic(account, authToken);

const NOW = new Date('2026-11-28T23:30:00.000Z');

/** Minimal chainable stand-in for the Supabase query builder the probes use. */
function fakeDb() {
  const numberRow = { e164: '+14632401404', capabilities: { voice: true, sms: true } };
  return {
    from(table: string) {
      const chain: any = {
        select: () => chain,
        eq: () => chain,
        limit: () => chain,
        maybeSingle: async () =>
          table === 'phone_numbers'
            ? { data: numberRow, error: null }
            : { data: null, error: null },
        then: (resolve: (value: unknown) => void) =>
          resolve(
            table === 'phone_calls'
              ? { data: null, error: null, count: 3 }
              : { data: [], error: null, count: 0 },
          ),
      };
      return chain;
    },
  };
}

function fetchSequence(statuses: number[]) {
  let index = 0;
  return vi.fn(async () => {
    const status = statuses[Math.min(index, statuses.length - 1)];
    index += 1;
    return new Response('{}', { status });
  });
}

function authorizationOf(call: unknown[]): string {
  const init = call[1] as RequestInit;
  return (init.headers as Record<string, string>).Authorization;
}

beforeEach(() => {
  vi.stubEnv('TWILIO_ACCOUNT_SID', account);
  vi.stubEnv('TWILIO_API_KEY_SID', apiKeySid);
  vi.stubEnv('TWILIO_API_KEY_SECRET', apiKeySecret);
  vi.stubEnv('TWILIO_AUTH_TOKEN', authToken);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Twilio readiness probe credential fallback', () => {
  it('(a) API-key 401 retries once with the auth token and passes', async () => {
    const fetchFn = fetchSequence([401, 200]);
    const readiness = await probePhoneReadiness(fakeDb(), {
      fetchFn: fetchFn as unknown as typeof fetch,
      now: NOW,
    });
    const accountCheck = readiness.checks.find((c) => c.id === 'twilio_account');
    expect(accountCheck?.status).toBe('pass');
    expect(accountCheck?.detail).toMatch(/auth token/);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(authorizationOf(fetchFn.mock.calls[0] as unknown[])).toBe(apiKeyAuth);
    expect(authorizationOf(fetchFn.mock.calls[1] as unknown[])).toBe(tokenAuth);
    // With the account verified, the primary number check now evaluates.
    expect(readiness.checks.find((c) => c.id === 'twilio_number')?.status).toBe('pass');
    expect(readiness.carrierReady).toBe(true);
  });

  it('(b) API-key success makes no fallback call', async () => {
    const fetchFn = fetchSequence([200]);
    const readiness = await probePhoneReadiness(fakeDb(), {
      fetchFn: fetchFn as unknown as typeof fetch,
      now: NOW,
    });
    expect(readiness.checks.find((c) => c.id === 'twilio_account')?.status).toBe('pass');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(authorizationOf(fetchFn.mock.calls[0] as unknown[])).toBe(apiKeyAuth);
  });

  it('(c) both credentials rejected reports the account check as failed', async () => {
    const fetchFn = fetchSequence([401, 401]);
    const readiness = await probePhoneReadiness(fakeDb(), {
      fetchFn: fetchFn as unknown as typeof fetch,
      now: NOW,
    });
    const accountCheck = readiness.checks.find((c) => c.id === 'twilio_account');
    expect(accountCheck?.status).toBe('fail');
    expect(accountCheck?.detail).toMatch(/401/);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(readiness.checks.find((c) => c.id === 'twilio_number')?.status).toBe('unknown');
    expect(readiness.carrierReady).toBe(false);
  });

  it('(d) voice_webhook is informational, never a failure', async () => {
    const fetchFn = fetchSequence([200]);
    const readiness = await probePhoneReadiness(fakeDb(), {
      fetchFn: fetchFn as unknown as typeof fetch,
      now: NOW,
    });
    const voice = readiness.checks.find((c) => c.id === 'voice_webhook');
    expect(voice?.status).toBe('info');
    expect(voice?.label).toBe('Inbound voice route: SIP trunk (not observable here)');
  });
});

describe('sendTwilioMessage credential fallback', () => {
  it('(a) API-key 401 retries once with the auth token and sends', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(new Response('{}', { status: 401 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ sid: messageSid }), { status: 201 }),
      );
    vi.stubGlobal('fetch', request);
    await expect(
      sendTwilioMessage({ from: '+14632401404', to: '+13175550100', body: 'Hello' }),
    ).resolves.toEqual({ messageId: messageSid });
    expect(request).toHaveBeenCalledTimes(2);
    expect(authorizationOf(request.mock.calls[0] as unknown[])).toBe(apiKeyAuth);
    expect(authorizationOf(request.mock.calls[1] as unknown[])).toBe(tokenAuth);
  });

  it('(b) API-key success sends with no fallback call', async () => {
    const request = vi.fn(
      async () => new Response(JSON.stringify({ sid: messageSid }), { status: 201 }),
    );
    vi.stubGlobal('fetch', request);
    await expect(
      sendTwilioMessage({ from: '+14632401404', to: '+13175550100', body: 'Hello' }),
    ).resolves.toEqual({ messageId: messageSid });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('non-401 failures are never retried (no duplicate sends)', async () => {
    const request = vi.fn(async () => new Response('{}', { status: 500 }));
    vi.stubGlobal('fetch', request);
    await expect(
      sendTwilioMessage({ from: '+14632401404', to: '+13175550100', body: 'Hello' }),
    ).rejects.toThrow('acceptance');
    expect(request).toHaveBeenCalledTimes(1);
  });
});
