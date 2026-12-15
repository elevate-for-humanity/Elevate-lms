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

async function navigateOnce(page, url) {
  const response = await page.goto(url, { waitUntil: 'domcontentloaded' });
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
} = {}) {
  try {
    return await navigateOnce(page, url);
  } catch (error) {
    const target = new URL(url);
    const message = error instanceof Error ? error.message : String(error);
    const failedTransport = transportFailure.test(message) || message === 'LOCAL_DEV_ERROR_DOCUMENT';
    if (!localHost.has(target.hostname) || !failedTransport) throw error;
    if (!await waitForReady(page.request, target.origin)) throw error;
    // The second navigation is outside the catch: a repeated failure is final.
    return navigateOnce(page, url);
  }
}
