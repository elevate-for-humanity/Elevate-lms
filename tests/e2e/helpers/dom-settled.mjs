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

/** One bounded evaluation in the document whose quiescence is being measured. */
export async function waitForDomSettled(page, scope = 'page') {
  if (!['page', 'images'].includes(scope)) throw new Error('Unknown DOM settling scope');
  const timeoutMs = 10_000;
  let deadlineTimer;
  const deadline = new Promise((_resolve, reject) => {
    deadlineTimer = setTimeout(() => reject(new Error(
      `Page DOM did not settle within ${timeoutMs}ms: browser evaluation did not complete`,
    )), timeoutMs);
  });
  try {
    // evaluate rejects if its execution context is destroyed; waitForFunction
    // can restart in a replacement document. Same-document history updates
    // also emit framenavigated, so that event cannot identify document loss.
    // The browser owns observer cleanup; no later cleanup RPC can extend this
    // transport deadline or turn a lost context into a second observation.
    const settled = await Promise.race([
      page.evaluate(observeDomQuiescence, {
        scope, quietMs: 300, timeoutMs, expectedUrl: page.url(),
      }),
      deadline,
    ]);
    if (settled !== true) throw new Error('DOM settling observation was lost');
  } finally {
    clearTimeout(deadlineTimer);
  }
}
