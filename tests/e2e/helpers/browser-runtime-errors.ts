import type { Page } from '@playwright/test';

export interface CapturedBrowserError {
  message: string;
  stack?: string;
  time: number;
}

export interface CancelledBrowserRequest {
  url: string;
  errorText: string;
  time: number;
}

/** A tracked request that received an HTTP response, including failures. */
export interface CompletedBrowserRequest {
  url: string;
  status: number;
  time: number;
}

/**
 * Track only the small set of authenticated GETs involved in navigation:
 * Supabase account/notification reads and the app notification-preferences API.
 * A successful unrelated request must never hide a genuine access failure.
 */
export function isTrackedClientRead(
  requestUrl: string,
  method: string,
  authOrigin: string,
  appOrigin: string,
): boolean {
  if (method !== 'GET') return false;
  let url: URL;
  try { url = new URL(requestUrl); } catch { return false; }
  return (url.origin === authOrigin &&
      (url.pathname === '/auth/v1/user' || url.pathname === '/rest/v1/notifications')) ||
    (url.origin === appOrigin && url.pathname === '/api/notifications/preferences');
}

/**
 * Reads that settle once and can be waited on before leaving a document.
 * Excludes recurring pollers (e.g. /api/notifications/preferences, refreshed on
 * a timer and on window focus) which never stop and would deadlock a wait.
 */
export function isSettlingClientRead(
  requestUrl: string,
  method: string,
  authOrigin: string,
  appOrigin: string,
): boolean {
  if (!isTrackedClientRead(requestUrl, method, authOrigin, appOrigin)) return false;
  try {
    return new URL(requestUrl).origin === authOrigin;
  } catch {
    return false;
  }
}

/**
 * Decide whether a WebKit "due to access control checks" page error is a
 * spurious abort report rather than a real access-control failure.
 *
 * WebKit reports a `pageError` in this format when an in-flight fetch is
 * superseded or abandoned during navigation. Require independent evidence
 * of a harmless abort instead of trusting the hostname. Even a same-origin
 * request can fail due to redirects, response policy or transport errors:
 *
 *  1. A paired `requestfailed` cancellation ("Load request cancelled").
 *  2. The exact URL completed with a 2xx response, scoped by the caller to the
 *     tracked read endpoints. A different timestamped notification URL is a
 *     different request; a nearby success or cancellation cannot attest it.
 *
 * Without any of this evidence the error stays a failure, so an actual CORS or
 * authorization regression is never hidden.
 */
export function isConfirmedWebKitCancellation(
  error: CapturedBrowserError,
  requests: CancelledBrowserRequest[],
  browserName: string,
  completedRequests: CompletedBrowserRequest[] = [],
): boolean {
  if (browserName !== 'webkit') return false;
  // WebKit puts the offending URL in the page error message (the stack is often
  // empty), and the URL may appear with or without a scheme. Read both fields
  // and normalize to host+path so either form matches the cancelled request.
  const text = `${error.message ?? ''}\n${error.stack ?? ''}`;
  if (!/due to access control checks\./.test(text)) return false;
  const fragment = text.match(
    /(?:https?:\/\/|\/\/|\/)([a-z0-9.-]+\.[a-z]{2,}\/\S+?)\s+due to access control checks\./i,
  )?.[1];
  if (!fragment) return false;
  const normalize = (value: string) => value.replace(/^https?:\/\//, '');
  const isExactRead = (request: { url: string; time: number }) =>
    normalize(request.url) === fragment && Math.abs(request.time - error.time) <= 3000;
  // Preserve a failure recorded for the specific read even when another
  // poll of the same query succeeded or was cancelled during navigation.
  if (completedRequests.some(request => isExactRead(request) && request.status >= 300) ||
      requests.some(request => isExactRead(request) && request.errorText !== 'Load request cancelled')) return false;
  const matches = (requestUrl: string) => normalize(requestUrl) === fragment;
  const cancelled = requests.some(
    (request) =>
      matches(request.url) &&
      request.errorText === 'Load request cancelled' &&
      Math.abs(request.time - error.time) <= 250,
  );
  if (cancelled) return true;
  return completedRequests.some(
    (request) =>
      matches(request.url) && request.status >= 200 && request.status < 300 &&
      Math.abs(request.time - error.time) <= 3000,
  );
}

function hostOf(origin: string): string {
  try {
    return new URL(origin).host.toLowerCase();
  } catch {
    return '';
  }
}

/** One observed link in a redirect chain: the URL that answered, and where it pointed. */
export interface RedirectedBrowserRequest {
  /** URL of the request that received the redirect response. */
  url: string;
  /** Absolute URL the redirect pointed at. */
  redirectUrl: string;
  /** 3xx status of the redirect response, or 0 when reconstructed from a failed request's chain. */
  status: number;
  /** True when the originating request carried Next.js prefetch/RSC markers. */
  prefetch: boolean;
  time: number;
}

/**
 * Next.js speculative loads identify themselves: link prefetches carry the
 * router prefetch header, and both prefetches and click navigations fetch the
 * RSC payload. A plain application fetch carries none of these markers, so
 * its failure is never excused by the classifier below.
 */
export function isPrefetchOrRscRequest(headers: Record<string, string>): boolean {
  const normalized: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) normalized[name.toLowerCase()] = value;
  if (normalized['next-router-prefetch'] === '1' || normalized['rsc'] === '1') return true;
  return ['sec-purpose', 'purpose', 'x-purpose'].some(
    (name) => /prefetch/i.test(normalized[name] ?? ''),
  );
}

/** A request that failed, with the markers needed to pair it to a page error. */
export interface FailedBrowserRequest {
  url: string;
  errorText: string;
  /** True when the request carried Next.js prefetch/RSC markers. */
  prefetch: boolean;
  time: number;
}

/** Remove the router's cache-busting `_rsc` parameter without re-encoding the rest. */
function stripRscParam(rawUrl: string): string {
  return rawUrl
    .replace(/([?&])_rsc=[^&]*&/, '$1')
    .replace(/([?&])_rsc=[^&]*$/, '$1')
    .replace(/\?$/, '');
}

/**
 * Decide whether a WebKit "due to access control checks" page error is the
 * known cross-subdomain prefetch artifact rather than a real failure.
 *
 * Mechanism (proven against production, Dec 24, 2026): a same-origin
 * `<Link>` on a public page points at a path the portal router answers with
 * a 307 to a different subdomain. Next.js prefetches the link with fetch();
 * the fetch follows the redirect cross-origin, the target returns no CORS
 * grant, and WebKit surfaces the blocked load as an unhandled page error.
 * Chromium swallows the same prefetch failure silently. Clicking the link
 * performs an ordinary document navigation and works, so real users are
 * unaffected — but an application fetch failing the same way would be a
 * genuine defect, which is why the excuse requires paired evidence.
 *
 * What is observable depends on the engine. Where a 3xx response (or a
 * failed request's redirect chain) is recorded, the excuse requires the
 * exact error URL to be that redirect's cross-origin target for a
 * prefetch/RSC request within 3s. Playwright's WebKit exposes neither the
 * redirect response nor the chain for this failure — the only observables
 * are the original prefetch request failing with "Preflight response is
 * not successful" and the page error naming the target. For that pair the
 * excuse additionally requires the failed request to be tied to the error
 * URL by the router's own hand-off: either the target's `redirect` query
 * parameter decodes to the failed request's URL (the login hand-off), or
 * the target keeps the failed request's path and decoded query on a
 * different origin (the subdomain hand-off).
 *
 * Without that paired evidence the error stays a failure.
 */
export function isConfirmedCrossOriginPrefetchAbort(
  error: CapturedBrowserError,
  redirects: RedirectedBrowserRequest[],
  browserName: string,
  failedRequests: FailedBrowserRequest[] = [],
): boolean {
  if (browserName !== 'webkit') return false;
  const text = `${error.message ?? ''}\n${error.stack ?? ''}`;
  if (!/due to access control checks\./.test(text)) return false;
  const fragment = text.match(
    /(?:https?:\/\/|\/\/|\/)([a-z0-9.-]+\.[a-z]{2,}\/\S+?)\s+due to access control checks\./i,
  )?.[1];
  if (!fragment) return false;
  const normalize = (value: string) => value.replace(/^https?:\/\//, '');
  const viaRedirect = redirects.some((redirect) => {
    if (!redirect.prefetch) return false;
    if (normalize(redirect.redirectUrl) !== fragment) return false;
    if (Math.abs(redirect.time - error.time) > 3000) return false;
    try {
      return new URL(redirect.redirectUrl).origin !== new URL(redirect.url).origin;
    } catch {
      return false;
    }
  });
  if (viaRedirect) return true;
  let target: URL;
  try {
    target = new URL(`https://${fragment}`);
  } catch {
    return false;
  }
  // Query comparison uses decoded parameters: the same query reaches the
  // error message with '+' for spaces while the request URL carries '%20'
  // (the store contact link, verified live). Keys and decoded values must
  // still match exactly, in full.
  const canonicalQuery = (url: URL) =>
    [...url.searchParams.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, value]) => `${key}=${value}`)
      .join('&');
  return failedRequests.some((failed) => {
    if (!failed.prefetch) return false;
    if (!/preflight response is not successful/i.test(failed.errorText)) return false;
    if (Math.abs(failed.time - error.time) > 3000) return false;
    let sourceUrl: URL;
    try {
      sourceUrl = new URL(stripRscParam(failed.url));
    } catch {
      return false;
    }
    // Login hand-off: the target carries the source URL as its redirect parameter.
    const redirectParam = target.searchParams.get('redirect');
    if (redirectParam) {
      try {
        const redirectSource = new URL(redirectParam);
        if (
          redirectSource.origin === sourceUrl.origin &&
          redirectSource.pathname === sourceUrl.pathname &&
          canonicalQuery(redirectSource) === canonicalQuery(sourceUrl)
        ) {
          return true;
        }
      } catch {
        // An unparseable redirect parameter is not evidence.
      }
    }
    // Subdomain hand-off: same path and query, different origin.
    return (
      sourceUrl.origin !== target.origin &&
      sourceUrl.pathname === target.pathname &&
      canonicalQuery(sourceUrl) === canonicalQuery(target)
    );
  });
}

/**
 * Record redirect evidence on a page: every 3xx response's target, plus the
 * chains of failed requests (reconstructed from `redirectedFrom()`), so the
 * classifier above can pair a page error with the redirect that caused it.
 * Mirrors the observeDocumentStability wiring style.
 */
export function trackRedirectedRequests(page: Page): RedirectedBrowserRequest[] {
  const redirects: RedirectedBrowserRequest[] = [];
  page.on('response', (response) => {
    const status = response.status();
    if (status < 300 || status >= 400) return;
    const location = response.headers()['location'];
    if (!location) return;
    try {
      redirects.push({
        url: response.url(),
        redirectUrl: new URL(location, response.url()).toString(),
        status,
        prefetch: isPrefetchOrRscRequest(response.request().headers()),
        time: Date.now(),
      });
    } catch {
      // An unparseable Location header is not evidence; leave it unrecorded.
    }
  });
  page.on('requestfailed', (request) => {
    let root = request;
    while (root.redirectedFrom()) root = root.redirectedFrom()!;
    if (root === request) return;
    redirects.push({
      url: root.url(),
      redirectUrl: request.url(),
      status: 0,
      prefetch: isPrefetchOrRscRequest(root.headers()),
      time: Date.now(),
    });
  });
  return redirects;
}

/**
 * Record every failed request on a page with its prefetch/RSC markers.
 * Playwright's WebKit exposes neither the redirect response nor the chain
 * for a CORS-blocked prefetch, so this failure record is the evidence the
 * classifier pairs with the resulting page error.
 */
export function trackFailedRequests(page: Page): FailedBrowserRequest[] {
  const failed: FailedBrowserRequest[] = [];
  page.on('requestfailed', (request) => {
    failed.push({
      url: request.url(),
      errorText: request.failure()?.errorText || '',
      prefetch: isPrefetchOrRscRequest(request.headers()),
      time: Date.now(),
    });
  });
  return failed;
}


