import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { observeDomQuiescence, waitForDomSettled } from '../e2e/helpers/dom-settled.mjs';

const stateKey = '__efhDomSettleState';
const browserState = () => (window as any)[stateKey];

function observe(scope = 'images') {
  let finished = false;
  const outcome = observeDomQuiescence({
    scope, quietMs: 300, timeoutMs: 10_000, expectedUrl: location.href,
  }).then(
    value => ({ value, error: undefined }),
    error => ({ value: undefined, error }),
  ).finally(() => { finished = true; });
  return { outcome, finished: () => finished };
}

function browserPage() {
  const page: any = new EventEmitter();
  const frame = {};
  const dispose = vi.fn().mockResolvedValue(undefined);
  page.mainFrame = () => frame;
  page.url = () => location.href;
  // The browser can keep processing mutations/timers while additional
  // host-side evaluate requests never return, as in the failed CI trace.
  let evaluations = 0;
  page.evaluate = vi.fn(async (predicate, args) => {
    if (++evaluations > 1) return new Promise(() => {});
    return predicate(args);
  });
  page.waitForFunction = vi.fn(async (predicate, args) => {
    await predicate(args);
    return { dispose };
  });
  return { page, frame, dispose };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
  document.body.innerHTML = '<main><h1>Program</h1><div id="images"><img alt="Training"></div><p>Ready</p></main>';
});

afterEach(() => {
  browserState()?.observer?.disconnect();
  delete (window as any)[stateKey];
  vi.clearAllTimers();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('accessibility DOM quiescence', () => {
  it('requires a full initial 300 ms and cleans up its observer and timers', async () => {
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
    const waiting = observe();
    await vi.advanceTimersByTimeAsync(299);
    expect(waiting.finished()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await waiting.outcome).toEqual({ value: true, error: undefined });
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(browserState()).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ['image alt change', () => document.querySelector('img')!.setAttribute('alt', 'Updated')],
    ['nested image mount', () => {
      const subtree = document.createElement('section');
      subtree.innerHTML = '<div><img alt="New training"></div>';
      document.body.append(subtree);
    }],
    ['nested image removal', () => document.querySelector('#images')!.remove()],
  ])('restarts the entire quiet window for a late %s', async (_label, mutate) => {
    const waiting = observe();
    await vi.advanceTimersByTimeAsync(299);
    mutate();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(299);
    expect(waiting.finished()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await waiting.outcome).toEqual({ value: true, error: undefined });
    expect(performance.now()).toBe(599);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ['unrelated text', () => { document.querySelector('p')!.textContent = 'Playing'; }],
    ['non-image alt attribute', () => document.querySelector('p')!.setAttribute('alt', 'Text')],
    ['an attribute outside the alt filter', () => document.querySelector('img')!.setAttribute('src', '/training.jpg')],
  ])('keeps the image-only mutation filter for %s', async (_label, mutate) => {
    const waiting = observe();
    await vi.advanceTimersByTimeAsync(299);
    mutate();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(1);
    expect(await waiting.outcome).toEqual({ value: true, error: undefined });
  });

  it('counts unrelated child-list changes when the full page is being scanned', async () => {
    const waiting = observe('page');
    await vi.advanceTimersByTimeAsync(299);
    document.querySelector('p')!.textContent = 'New content';
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(299);
    expect(waiting.finished()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await waiting.outcome).value).toBe(true);
  });

  it('rejects continuous relevant mutations at the original 10 second deadline', async () => {
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
    const waiting = observe();
    for (let count = 1; count < 40; count += 1) {
      await vi.advanceTimersByTimeAsync(250);
      document.querySelector('img')!.setAttribute('alt', `Frame ${count}`);
      await Promise.resolve();
    }
    await vi.advanceTimersByTimeAsync(249);
    expect(waiting.finished()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await waiting.outcome).error.message).toMatch(/did not settle within 10000ms: 250ms.*39 counted mutations/);
    expect(performance.now()).toBe(10_000);
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(browserState()).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses elapsed browser time even if the wall clock changes', async () => {
    const waiting = observe();
    await vi.advanceTimersByTimeAsync(299);
    vi.setSystemTime(Date.now() + 60_000);
    expect(waiting.finished()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await waiting.outcome).value).toBe(true);
    expect(performance.now()).toBe(300);
  });

  it('includes queued observer records before accepting the quiet boundary', async () => {
    const waiting = observe();
    const observer = browserState().observer;
    const takeRecords = observer.takeRecords.bind(observer);
    vi.spyOn(observer, 'takeRecords').mockImplementationOnce(() => {
      // This mutation is queued but its observer callback has not run yet.
      document.querySelector('img')!.setAttribute('alt', 'Just mounted');
      return takeRecords();
    });
    await vi.advanceTimersByTimeAsync(300);
    expect(waiting.finished()).toBe(false);
    await vi.advanceTimersByTimeAsync(299);
    expect(waiting.finished()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await waiting.outcome).value).toBe(true);
    expect(performance.now()).toBe(600);
  });

  it('does not pass a quiet callback that resumes after the absolute deadline', async () => {
    const waiting = observe();
    vi.spyOn(performance, 'now').mockReturnValue(10_001);
    await vi.advanceTimersByTimeAsync(300);
    expect((await waiting.outcome).error.message).toMatch(/did not settle within 10000ms/);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ['disconnected', () => browserState().observer.disconnect()],
    ['deleted', () => { delete (window as any)[stateKey]; }],
    ['replaced', () => { (window as any)[stateKey] = {}; }],
    ['rebound to another observer', () => { browserState().observer = {}; }],
  ])('fails closed if the active observer is %s', async (_label, loseObserver) => {
    const waiting = observe();
    loseObserver();
    await vi.advanceTimersByTimeAsync(300);
    expect((await waiting.outcome).error.message).toBe('DOM settling observation was lost');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects pagehide and cleans up before navigation destroys the context', async () => {
    const waiting = observe();
    window.dispatchEvent(new Event('pagehide'));
    expect((await waiting.outcome).error.message).toBe('DOM settling document changed');
    expect(browserState()).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects replacement of the observed document root', async () => {
    const original = document.documentElement;
    const waiting = observe();
    document.replaceChild(document.createElement('html'), original);
    try {
      await vi.advanceTimersByTimeAsync(300);
      expect((await waiting.outcome).error.message).toBe('DOM settling document changed');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      document.replaceChild(original, document.documentElement);
    }
  });

  it('still rejects a same-document history change to a different URL', async () => {
    const originalUrl = location.href;
    const waiting = observe();
    history.replaceState(null, '', originalUrl + '#different-target');
    try {
      await vi.advanceTimersByTimeAsync(300);
      expect((await waiting.outcome).error.message).toBe('DOM settling document changed');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      history.replaceState(null, '', originalUrl);
    }
  });
});

describe('accessibility browser transport boundary', () => {
  it.each(['page', 'images'])('accepts same-document history replacement after the %s observer starts', async scope => {
    const { page, frame } = browserPage();
    const originalDocument = document;
    const originalUrl = location.href;
    const outcome = waitForDomSettled(page, scope).then(() => ({ settled: true }), error => ({ error }));
    await vi.advanceTimersByTimeAsync(180);
    history.replaceState({ hydrationComplete: true }, '', originalUrl);
    page.emit('framenavigated', frame);
    await vi.advanceTimersByTimeAsync(120);
    expect(document).toBe(originalDocument);
    expect(location.href).toBe(originalUrl);
    expect(await outcome).toEqual({ settled: true });
    expect(performance.now()).toBe(300);
    expect(browserState()).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('completes one browser-owned quiet wait when subsequent host evaluate calls stall', async () => {
    const { page, dispose } = browserPage();
    let finished = false;
    const waiting = waitForDomSettled(page, 'images').then(() => { finished = true; });
    await vi.advanceTimersByTimeAsync(183);
    expect(finished).toBe(false);
    document.querySelector('img')!.setAttribute('alt', 'Late alt update');
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(299);
    expect(finished).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await waiting;
    expect(finished).toBe(true);
    expect(page.evaluate).toHaveBeenCalledExactlyOnceWith(observeDomQuiescence, {
      scope: 'images', quietMs: 300, timeoutMs: 10_000, expectedUrl: location.href,
    });
    expect(page.waitForFunction).not.toHaveBeenCalled();
    expect(dispose).not.toHaveBeenCalled();
    expect(page.listenerCount('framenavigated')).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not accept a new document even when navigation keeps the same URL', async () => {
    const { page, frame, dispose } = browserPage();
    const outcome = waitForDomSettled(page).catch(error => error);
    await vi.advanceTimersByTimeAsync(150);
    window.dispatchEvent(new Event('pagehide'));
    page.emit('framenavigated', frame);
    expect((await outcome).message).toBe('DOM settling document changed');
    expect(page.evaluate).toHaveBeenCalledTimes(1);
    expect(page.waitForFunction).not.toHaveBeenCalled();
    expect(dispose).not.toHaveBeenCalled();
    expect(page.listenerCount('framenavigated')).toBe(0);
    expect(browserState()).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not confuse child frame navigation with replacement of the observed page', async () => {
    const { page } = browserPage();
    const waiting = waitForDomSettled(page);
    page.emit('framenavigated', {});
    await vi.advanceTimersByTimeAsync(300);
    await expect(waiting).resolves.toBeUndefined();
  });

  it('does not wait on a cleanup RPC after the browser has settled', async () => {
    const { page, dispose } = browserPage();
    dispose.mockImplementation(() => new Promise(() => {}));
    const waiting = waitForDomSettled(page);
    await vi.advanceTimersByTimeAsync(300);
    await expect(waiting).resolves.toBeUndefined();
    expect(dispose).not.toHaveBeenCalled();
    expect(page.evaluate).toHaveBeenCalledTimes(1);
    expect(page.waitForFunction).not.toHaveBeenCalled();
    expect(page.listenerCount('framenavigated')).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('preserves context-destruction failure without starting another observation', async () => {
    const { page } = browserPage();
    const failure = new Error('Execution context was destroyed');
    page.evaluate.mockRejectedValueOnce(failure).mockResolvedValueOnce(true);
    await expect(waitForDomSettled(page)).rejects.toBe(failure);
    expect(page.listenerCount('framenavigated')).toBe(0);
    expect(page.evaluate).toHaveBeenCalledTimes(1);
    expect(page.waitForFunction).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('bounds a stalled evaluation channel at the original host deadline', async () => {
    const { page } = browserPage();
    page.evaluate.mockImplementationOnce(() => new Promise(() => {}));
    let finished = false;
    const outcome = waitForDomSettled(page).catch(error => error).finally(() => { finished = true; });
    await vi.advanceTimersByTimeAsync(9_999);
    expect(finished).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await outcome).message).toBe('Page DOM did not settle within 10000ms: browser evaluation did not complete');
    expect(performance.now()).toBe(10_000);
    expect(page.evaluate).toHaveBeenCalledTimes(1);
    expect(page.waitForFunction).not.toHaveBeenCalled();
    expect(browserState()).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not accept a result without the measured browser quiet proof', async () => {
    const { page } = browserPage();
    page.evaluate.mockResolvedValueOnce(undefined);
    await expect(waitForDomSettled(page)).rejects.toThrow('DOM settling observation was lost');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cleans up by the browser deadline even after the outer transport wait times out', async () => {
    const { page } = browserPage();
    let browserFailure: Error | undefined;
    page.evaluate.mockImplementation((predicate, args) => new Promise((resolve, reject) => {
      // The browser starts its own deadline once the request arrives.
      setTimeout(() => {
        predicate(args).then(resolve, error => { browserFailure = error; reject(error); });
      }, 50);
    }));
    const outcome = waitForDomSettled(page, 'images').catch(error => error);
    for (let count = 1; count < 40; count += 1) {
      await vi.advanceTimersByTimeAsync(250);
      document.querySelector('img')!.setAttribute('alt', `Frame ${count}`);
      await Promise.resolve();
    }
    await vi.advanceTimersByTimeAsync(250);
    expect((await outcome).message).toBe('Page DOM did not settle within 10000ms: browser evaluation did not complete');
    expect(browserState()).toBeDefined();
    await vi.advanceTimersByTimeAsync(50);
    expect(browserFailure?.message).toMatch(/did not settle within 10000ms/);
    expect(browserState()).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    expect(page.listenerCount('framenavigated')).toBe(0);
  });
});
