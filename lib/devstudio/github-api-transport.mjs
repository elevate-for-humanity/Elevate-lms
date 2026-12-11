/** Transport for the PARIS engine's GitHub API calls.
 *
 * githubJson() used to issue every api.github.com call with a single
 * AbortSignal.timeout(30_000) and no retry, so a transient GitHub API stall
 * past 30s surfaced as a bare TimeoutError. The phase classifier could only
 * bucket that as PARIS_UPSTREAM_TRANSPORT_UNATTRIBUTED, and when the stall
 * landed in the checkpoint save's finally it discarded a planner turn that
 * had already completed (evidence run 48541103242, turn 17, ~31s).
 *
 * This transport retries idempotent GETs only: 3 attempts, a fresh abort
 * signal per attempt, retrying transport failures (timeout, fetch failed)
 * and HTTP 502/503/504 with 1s then 2s backoff. Writes are never replayed.
 * A retryable HTTP status on the final attempt is returned to the caller so
 * githubJson keeps raising its long-standing "GitHub API <status>" error;
 * only transport-level exhaustion throws, and it throws an attributed
 * PARIS_GITHUB_TRANSPORT_FAILURE carrying the method and path only — no
 * tokens, no bodies — so this dependency can never again be unattributed.
 * Any other thrown error propagates unchanged.
 */

export const GITHUB_TRANSPORT_ERROR_CODE = 'PARIS_GITHUB_TRANSPORT_FAILURE';

const MAX_GET_ATTEMPTS = 3;
const BACKOFF_MS = [1000, 2000];
const RETRYABLE_STATUSES = new Set([502, 503, 504]);
const DEFAULT_TIMEOUT_MS = 30_000;

function isTransportFailure(error) {
  if (!error || typeof error !== 'object') return false;
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return true;
  return error instanceof TypeError && /fetch failed|terminated|socket hang up|ECONNRESET/i.test(String(error.message ?? ''));
}

function requestPath(url) {
  try {
    return new URL(String(url)).pathname;
  } catch {
    return String(url).split('?')[0].slice(0, 200);
  }
}

function transportFailure(method, url, cause) {
  const failure = new Error(`${GITHUB_TRANSPORT_ERROR_CODE}: ${method} ${requestPath(url)}`);
  failure.code = GITHUB_TRANSPORT_ERROR_CODE;
  failure.cause = cause;
  return failure;
}

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Fetch with the bounded GitHub retry policy above. `options.fetchImpl`
 * and `options.sleep` exist for tests; production uses the globals.
 * A caller-supplied `init.signal` is honored as-is and disables retrying:
 * the caller owns that abort contract. */
export async function githubApiFetch(url, init = {}, options = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const sleep = options.sleep ?? defaultSleep;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const now = options.now ?? Date.now;
  const deadlineMs = options.deadlineMs ?? Infinity;
  const method = String(init.method ?? 'GET').toUpperCase();
  const callerSignal = init.signal ?? null;
  const attemptsAllowed = !callerSignal && method === 'GET' ? MAX_GET_ATTEMPTS : 1;
  let lastTransportFailure = null;
  for (let attempt = 1; attempt <= attemptsAllowed; attempt += 1) {
    const remaining = deadlineMs - now();
    if (remaining <= 0) break;
    let response;
    try {
      response = await fetchImpl(url, {
        ...init,
        signal: callerSignal ?? AbortSignal.timeout(Math.max(1, Math.min(timeoutMs, remaining))),
      });
      // Consume the body within the attempt's timeout and retry boundary.
      // Preserve the original Response interface for callers.
      if (options.bufferBody && !(method === 'GET' && RETRYABLE_STATUSES.has(response.status) && attempt < attemptsAllowed && deadlineMs - now() > BACKOFF_MS[attempt - 1])) {
        const bytes = await response.arrayBuffer();
        response = new Response([204, 205, 304].includes(response.status) ? null : bytes, {
          status: response.status, statusText: response.statusText, headers: response.headers,
        });
      }
    } catch (error) {
      if (!isTransportFailure(error)) throw error;
      lastTransportFailure = error;
      if (attempt < attemptsAllowed && deadlineMs - now() > BACKOFF_MS[attempt - 1]) {
        await sleep(BACKOFF_MS[attempt - 1]);
        continue;
      }
      break;
    }
    if (method === 'GET' && RETRYABLE_STATUSES.has(response.status) && attempt < attemptsAllowed && deadlineMs - now() > BACKOFF_MS[attempt - 1]) {
      // Release the stalled response before the next attempt.
      try { await response.body?.cancel(); } catch { /* best effort */ }
      await sleep(BACKOFF_MS[attempt - 1] ?? BACKOFF_MS[BACKOFF_MS.length - 1]);
      continue;
    }
    return response;
  }
  throw transportFailure(method, url, lastTransportFailure);
}
