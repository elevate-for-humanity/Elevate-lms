/** Runs entirely in the page. It must not close over module variables. */
export function observeDomQuiescence({ scope, quietMs, timeoutMs, expectedUrl }) {
  const observedDocument = document;
  const root = document.documentElement;
  if (!root || location.href !== expectedUrl) throw new Error('DOM settling document changed');
  const stateKey = '__efhDomSettleState';
  if (window[stateKey]) throw new Error('DOM settling observation already active');
  const state = { observer: null, active: true };
  window[stateKey] = state;
  const startedAt = performance.now();
  const deadline = startedAt + timeoutMs;
  let lastMutationAt = startedAt;
  let mutationCount = 0;
  let quietTimer;
  let deadlineTimer;
  let disconnect;
  let onPageHide;

  const waiting = new Promise((resolve, reject) => {
    let finished = false;
    const fail = message => {
      if (finished) return;
      finished = true;
      reject(new Error(message));
    };
    const observationIntact = () => {
      if (document !== observedDocument || document.documentElement !== root || location.href !== expectedUrl) {
        fail('DOM settling document changed');
        return false;
      }
      if (window[stateKey] !== state || !state.active || state.observer !== observer) {
        fail('DOM settling observation was lost');
        return false;
      }
      return true;
    };
    const containsImage = node =>
      node instanceof Element && (node.matches('img') || !!node.querySelector('img'));
    const relevant = records => scope === 'page' || records.some(record =>
      record.type === 'attributes'
        ? record.target instanceof HTMLImageElement
        : Array.from(record.addedNodes).some(containsImage) ||
          Array.from(record.removedNodes).some(containsImage));
    const armQuietCheck = delay => {
      clearTimeout(quietTimer);
      quietTimer = setTimeout(check, delay);
    };
    const changed = records => {
      if (finished || !records.length || !observationIntact() || !relevant(records)) return;
      lastMutationAt = performance.now();
      mutationCount += 1;
      armQuietCheck(quietMs);
    };
    const timedOut = () => fail(
      `Page DOM did not settle within ${timeoutMs}ms: ` +
      `${Math.floor(performance.now() - lastMutationAt)}ms since the last counted mutation; ` +
      `${mutationCount} counted mutations`,
    );
    const check = () => {
      if (finished || !observationIntact()) return;
      // Include mutations queued immediately before this timer's callback.
      changed(observer.takeRecords());
      const now = performance.now();
      if (now >= deadline) return timedOut();
      const quietForMs = now - lastMutationAt;
      if (quietForMs < quietMs) return armQuietCheck(quietMs - quietForMs);
      finished = true;
      resolve(true);
    };
    const observer = new MutationObserver(changed);
    state.observer = observer;
    disconnect = observer.disconnect.bind(observer);
    observer.disconnect = () => { state.active = false; disconnect(); };
    onPageHide = () => fail('DOM settling document changed');
    window.addEventListener('pagehide', onPageHide);
    observer.observe(root, {
      childList: true, subtree: true,
      ...(scope === 'images' ? { attributes: true, attributeFilter: ['alt'] } : {}),
    });
    deadlineTimer = setTimeout(timedOut, timeoutMs);
    armQuietCheck(quietMs);
  });
  return waiting.finally(() => {
    state.active = false;
    clearTimeout(quietTimer);
    clearTimeout(deadlineTimer);
    disconnect?.();
    if (onPageHide) window.removeEventListener('pagehide', onPageHide);
    if (window[stateKey] === state) delete window[stateKey];
  });
}

/** One bounded browser operation, rather than repeated host-side evaluate calls. */
export async function waitForDomSettled(page, scope = 'page') {
  if (!['page', 'images'].includes(scope)) throw new Error('Unknown DOM settling scope');
  const frame = page.mainFrame();
  let navigated = false;
  const onNavigation = changedFrame => { if (changedFrame === frame) navigated = true; };
  page.on('framenavigated', onNavigation);
  try {
    // The predicate returns a Promise that resolves true only after measured
    // quiescence. The browser owns both timers and cleans up before it resolves.
    // Playwright supplies the outer deadline if the evaluation channel stalls.
    const handle = await page.waitForFunction(observeDomQuiescence, {
      scope, quietMs: 300, timeoutMs: 10_000, expectedUrl: page.url(),
    }, { timeout: 10_000 });
    await handle.dispose();
    if (navigated) throw new Error('DOM settling document changed');
  } finally {
    page.off('framenavigated', onNavigation);
  }
}
