const transportFailure = /ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE|ERR_CONNECTION_REFUSED|ERR_INCOMPLETE_CHUNKED_ENCODING|ERR_CONTENT_LENGTH_MISMATCH|ECONNRESET|ECONNREFUSED|socket hang up/i;
const errorDocument = /^(?:chrome-error:\/\/|about:neterror)/i;
const localHost = new Set(['localhost', '127.0.0.1', '[::1]']);

export async function waitForAppReady(request, origin, {
  now = Date.now,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  const deadline = now() + 15_000;
  while (now() < deadline) {
    try {
      const response = await request.get(`${origin}/login`, {
        maxRedirects: 5,
        timeout: Math.min(2_000, deadline - now()),
      });
      const ready = response.status() < 400;
      await response.dispose();
      if (ready) return true;
    } catch {
      // Readiness probes are GETs; a refused connection cannot replay a form.
    }
    await wait(Math.min(250, Math.max(0, deadline - now())));
  }
  return false;
}

/** Prove a local dev server is ready before the first browser GET. */
export async function requireLocalAppReady(request, url, waitForReady = waitForAppReady) {
  const target = new URL(url);
  if (!localHost.has(target.hostname)) return;
  if (!await waitForReady(request, target.origin)) throw new Error('LOCAL_DEV_APP_NOT_READY');
}

async function gotoDocument(page, url, timeoutMs) {
  const options = { waitUntil: 'domcontentloaded', ...(timeoutMs === undefined ? {} : { timeout: timeoutMs }) };
  let target;
  try { target = new URL(url); } catch { /* Relative URLs retain Playwright's normal behavior. */ }
  if (!target || !localHost.has(target.hostname)) return page.goto(url, options);
  target.hash = '';
  let navigationRequest;
  let responseStatus;
  let interruptedTransport = '';
  const onRequest = request => {
    if (navigationRequest) return;
    try {
      if (request.isNavigationRequest() && request.method() === 'GET' &&
          request.frame() === page.mainFrame() && request.url() === target.href) navigationRequest = request;
    } catch { /* Requests without a frame cannot prove this navigation failed. */ }
  };
  const onResponse = response => {
    if (response.request() === navigationRequest) responseStatus = response.status();
  };
  const onFailure = request => {
    if (request !== navigationRequest) return;
    const failure = request.failure()?.errorText ?? '';
    if (transportFailure.test(failure)) interruptedTransport = failure;
  };
  page.on('request', onRequest);
  page.on('response', onResponse);
  page.on('requestfailed', onFailure);
  try {
    return await page.goto(url, options);
  } catch (error) {
    // A server restart can interrupt a successful streamed response while
    // goto reports only a DOMContentLoaded timeout. Preserve the failure of
    // this exact main-frame GET; a timeout alone never authorizes recovery.
    if (responseStatus >= 400) throw new Error(`LOCAL_DEV_HTTP_RESPONSE_INTERRUPTED: HTTP ${responseStatus}`, { cause: error });
    if (responseStatus >= 200 && responseStatus < 400 && interruptedTransport &&
        error instanceof Error && /^page\.goto: Timeout \d+ms exceeded\b/.test(error.message)) {
      throw new Error(`LOCAL_DEV_NAVIGATION_TRANSPORT_FAILURE: ${interruptedTransport}`, { cause: error });
    }
    throw error;
  } finally {
    page.off('request', onRequest);
    page.off('response', onResponse);
    page.off('requestfailed', onFailure);
  }
}

async function navigateOnce(page, url, timeoutMs) {
  const response = await gotoDocument(page, url, timeoutMs);
  // HTTP errors are application results, not permission to retry navigation.
  if (response && response.status() >= 400) return response;
  if (response) {
    const completionError = await response.finished();
    const failure = response.request().failure();
    if (failure) throw new Error(failure.errorText);
    if (completionError) throw completionError;
  }
  // A Next dev-server restart can send 200 headers, then abort the body.
  // Chromium commits its own error document and goto can resolve normally.
  // Inspect the document, not merely the response headers or requested URL.
  let currentDocument;
  try {
    currentDocument = await page.evaluate(() => window.location.href);
  } catch (error) {
    // A client-side redirect can destroy the JavaScript context after the GET
    // completed. Observe the newly committed document without replaying the GET
    // or any login submission. The bounded Playwright wait follows navigation.
    if (!(error instanceof Error) || !/Execution context was destroyed/i.test(error.message)) throw error;
    const handle = await page.waitForFunction(
      () => document.readyState !== 'loading' && window.location.href,
      undefined,
      { timeout: 5_000 },
    );
    try {
      currentDocument = await handle.jsonValue();
    } finally {
      await handle.dispose();
    }
    if (typeof currentDocument !== 'string' || !currentDocument) throw Error('LOCAL_DEV_DOCUMENT_OBSERVATION_INVALID');
  }
  if (errorDocument.test(currentDocument)) {
    throw new Error('LOCAL_DEV_ERROR_DOCUMENT');
  }
  return response;
}

/** Recover one failed local GET navigation; never replay login or other writes. */
export async function gotoWithRestartTolerance(page, url, {
  waitForReady = waitForAppReady,
  timeoutMs = /** @type {number | undefined} */ (undefined),
} = {}) {
  try {
    return await navigateOnce(page, url, timeoutMs);
  } catch (error) {
    const target = new URL(url);
    const message = error instanceof Error ? error.message : String(error);
    const failedTransport = transportFailure.test(message) || message === 'LOCAL_DEV_ERROR_DOCUMENT';
    if (!localHost.has(target.hostname) || !failedTransport) throw error;
    if (!await waitForReady(page.request, target.origin)) throw error;
    // The second navigation is outside the catch: a repeated failure is final.
    return navigateOnce(page, url, timeoutMs);
  }
}

function authenticatedBody(response, portal = false) {
  const proof = { settled: false, userId: '', pending: Promise.resolve() };
  proof.pending = (async () => {
    try {
      const body = await response.json();
      if (body?.success === true && typeof body.user?.id === 'string' && body.user.id &&
          (!portal || (Object.hasOwn(body, 'profile') && Array.isArray(body.secondaryRoles)))) {
        proof.userId = body.user.id;
      }
    } catch { /* Missing or interrupted authentication bodies are not proof. */ }
    finally { proof.settled = true; }
  })();
  return proof;
}

async function confirmedAuthentication(signIn, portal, deadline, now) {
  if (!signIn || !portal) return false;
  if (!signIn.settled || !portal.settled) {
    const remaining = deadline - now();
    if (remaining <= 0) return false;
    let timer;
    try {
      await Promise.race([
        Promise.all([signIn.pending, portal.pending]),
        new Promise(resolve => { timer = setTimeout(resolve, remaining); }),
      ]);
    } finally { clearTimeout(timer); }
  }
  return signIn.settled && portal.settled && Boolean(signIn.userId) && signIn.userId === portal.userId;
}

/** Submit once. A proven local destination GET can recover without replaying authentication. */
export async function submitLoginWithRestartTolerance(page, loginUrl, submit, {
  expectedDestination = url => !url.pathname.includes('/login'),
  waitForReady = waitForAppReady,
  now = Date.now,
} = {}) {
  const login = new URL(loginUrl);
  const timeout = 15_000;
  if (!localHost.has(login.hostname)) {
    await submit();
    await page.waitForURL(expectedDestination, { timeout });
    return;
  }
  const proofDeadline = now() + timeout;
  const signInUrl = new URL('/api/auth/signin', login.origin).href;
  const portalUrl = new URL('/api/auth/me?include=portal', login.origin).href;
  const acceptable = url => url.origin === login.origin &&
    !/^\/(?:login|unauthorized)(?:\/|$)/.test(url.pathname) && expectedDestination(url);
  let signInRequest, portalRequest, destinationRequest;
  let signInResponse, portalResponse, signInProof, portalProof;
  let destinationUrl = '', interruptedTransport = '', ambiguous = false;
  const onRequest = request => {
    try {
      if (request.frame() !== page.mainFrame()) return;
      if (request.url() === signInUrl && request.method() === 'POST') {
        if (signInRequest) ambiguous = true;
        else signInRequest = request;
        return;
      }
      if (request.url() === portalUrl && request.method() === 'GET' && signInResponse) {
        if (portalRequest) ambiguous = true;
        else portalRequest = request;
        return;
      }
      if (!portalResponse || !request.isNavigationRequest()) return;
      const target = new URL(request.url());
      if (destinationRequest || request.method() !== 'GET' || !acceptable(target)) {
        ambiguous = true;
        return;
      }
      destinationRequest = request;
      destinationUrl = target.href;
    } catch { /* A request without its original frame cannot authorize recovery. */ }
  };
  const onResponse = response => {
    const request = response.request();
    if (signInRequest && request === signInRequest) {
      if (signInResponse || response.status() !== 200) ambiguous = true;
      signInResponse = response;
      signInProof = authenticatedBody(response);
    } else if (portalRequest && request === portalRequest) {
      if (portalResponse || response.status() !== 200) ambiguous = true;
      portalResponse = response;
      portalProof = authenticatedBody(response, true);
    } else if (request === destinationRequest && response.status() >= 400) ambiguous = true;
  };
  const onFailure = request => {
    if (request === signInRequest || request === portalRequest) ambiguous = true;
    if (request !== destinationRequest) return;
    const failure = request.failure()?.errorText ?? '';
    if (transportFailure.test(failure)) interruptedTransport = failure;
  };
  page.on('request', onRequest);
  page.on('response', onResponse);
  page.on('requestfailed', onFailure);
  let failure, failed = false;
  try {
    await submit();
    await page.waitForURL(expectedDestination, { timeout });
    if (interruptedTransport) throw new Error(interruptedTransport);
  } catch (error) { failed = true; failure = error; }
  finally {
    page.off('request', onRequest);
    page.off('response', onResponse);
    page.off('requestfailed', onFailure);
  }
  if (!failed) return;
  if (ambiguous || !destinationRequest || !interruptedTransport || !(failure instanceof Error) ||
      !(transportFailure.test(failure.message) || (failure.name === 'TimeoutError' &&
        /^(?:locator\.click|page\.waitForURL): Timeout \d+ms exceeded\b/.test(failure.message))) ||
      !await confirmedAuthentication(signInProof, portalProof, proofDeadline, now)) throw failure;
  if (!await waitForReady(page.request, login.origin)) throw failure;

  // One recovery GET and the existing URL predicate share one 15-second bound.
  // navigateOnce deliberately cannot authorize a second GET or another submit.
  const recoveryDeadline = now() + timeout;
  let timer, expired = false;
  const deadlineFailure = () => new Error('LOCAL_AUTHENTICATED_NAVIGATION_RECOVERY_DEADLINE');
  const remainingTime = () => {
    const remaining = recoveryDeadline - now();
    if (expired || remaining <= 0) throw deadlineFailure();
    return remaining;
  };
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => { expired = true; reject(deadlineFailure()); }, timeout);
  });
  const recover = async () => {
    const response = await navigateOnce(page, destinationUrl, remainingTime());
    remainingTime();
    if (!response || response.status() < 200 || response.status() >= 400) {
      throw new Error('LOCAL_AUTHENTICATED_NAVIGATION_HTTP_FAILED');
    }
    if (!acceptable(new URL(page.url()))) throw new Error('LOCAL_AUTHENTICATED_NAVIGATION_DESTINATION_INVALID');
    await page.waitForURL(expectedDestination, { timeout: remainingTime() });
    remainingTime();
    if (!acceptable(new URL(page.url()))) throw new Error('LOCAL_AUTHENTICATED_NAVIGATION_DESTINATION_INVALID');
  };
  // Promise.race observes any late read rejection; expiry cannot start another
  // navigation or a URL wait after a slow response/document read eventually ends.
  try { await Promise.race([recover(), deadline]); }
  finally { clearTimeout(timer); }
}
