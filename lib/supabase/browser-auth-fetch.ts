import { AuthRetryableFetchError } from '@supabase/supabase-js';
import { timedFetch } from '@/lib/supabase/timed-fetch';

type BrowserAuthFetchOptions = {
  fetchImpl?: typeof fetch;
  now?: () => number;
  readRetryUntil?: () => number;
  writeRetryUntil?: (until: number) => void;
};

const DEFAULT_RETRY_MS = 30_000;
const MAX_RETRY_MS = 300_000;

function isTemporaryAuthStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status < 600);
}

/** Back off refresh requests only. Identity validation remains in Supabase. */
export function createBrowserAuthFetch(
  supabaseUrl: string,
  // Default transport is timedFetch (2.5s data reads, 15s auth) so a stalled
  // connection can never hang a browser Supabase call forever — the same
  // composition lib/supabase/server.ts and lib/supabase/recovery.ts already
  // use. The refresh 429 backoff below still applies on top of it. Callers
  // that need a different transport (middleware, tests) pass fetchImpl.
  { fetchImpl = timedFetch, now = Date.now, readRetryUntil, writeRetryUntil }: BrowserAuthFetchOptions = {},
): typeof fetch {
  const endpoint = new URL(supabaseUrl);
  let retryUntil = 0;
  function operation(input: RequestInfo | URL, init?: RequestInit): 'refresh' | 'verify' | null {
    try {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      const method = init?.method ?? (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET');
      if (url.origin !== endpoint.origin) return null;
      if (method.toUpperCase() === 'GET' && url.pathname === '/auth/v1/user') return 'verify';
      if (method.toUpperCase() === 'POST' && url.pathname === '/auth/v1/token' &&
        url.searchParams.get('grant_type') === 'refresh_token') return 'refresh';
    } catch { /* Other requests keep the caller's fetch behavior. */ }
    return null;
  }
  return async (input, init) => {
    const authOperation = operation(input, init);
    if (!authOperation) return fetchImpl(input, init);
    if (authOperation === 'verify') {
      const verified = await fetchImpl(input, init);
      if (isTemporaryAuthStatus(verified.status))
        throw new AuthRetryableFetchError('Authentication verification is temporarily unavailable.', verified.status);
      return verified;
    }
    const signal = init?.signal ?? (typeof Request !== 'undefined' && input instanceof Request ? input.signal : undefined);
    signal?.throwIfAborted();
    const current = now();
    let shared = 0;
    try { shared = Number(readRetryUntil?.() || 0); } catch { /* Storage may be unavailable. */ }
    if (Number.isFinite(shared) && shared > current && shared <= current + MAX_RETRY_MS)
      retryUntil = Math.max(retryUntil, shared);
    if (retryUntil > current) {
      throw new AuthRetryableFetchError('Authentication refresh is waiting for the provider retry window.', 429);
    }
    const response = await fetchImpl(input, init);
    if (isTemporaryAuthStatus(response.status)) {
      const raw = response.headers.get('retry-after');
      const seconds = raw?.trim() ? Number(raw) : NaN;
      const delay = Number.isFinite(seconds) ? seconds * 1000 : raw ? Date.parse(raw) - now() : DEFAULT_RETRY_MS;
      retryUntil = now() + Math.min(MAX_RETRY_MS, Math.max(1000, Number.isFinite(delay) ? delay : DEFAULT_RETRY_MS));
      try { writeRetryUntil?.(retryUntil); } catch { /* The in-memory bound still applies. */ }
      // auth-js 2.89 removes the stored session for a raw 408, 429 or most
      // 5xx responses. Keep it available for a later verified refresh and
      // respect the bounded backoff even for SDK-retryable gateway failures.
      throw new AuthRetryableFetchError('Authentication refresh is temporarily unavailable.', response.status);
    }
    return response;
  };
}

const browserFetchers = new Map<string, typeof fetch>();
export function getBrowserAuthFetch(supabaseUrl: string): typeof fetch {
  if (typeof window === 'undefined') return fetch;
  const origin = new URL(supabaseUrl).origin;
  let transport = browserFetchers.get(origin);
  if (!transport) {
    const key = 'efh:auth:refresh-retry:' + origin;
    transport = createBrowserAuthFetch(origin, {
      readRetryUntil: () => Number(window.localStorage.getItem(key) || 0),
      writeRetryUntil: until => window.localStorage.setItem(key, String(until)),
    });
    browserFetchers.set(origin, transport);
  }
  return transport;
}
