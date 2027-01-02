/**
 * Suppress benign client-disconnect errors (ECONNRESET / "aborted") in production logs.
 * Loaded from instrumentation (ESM), apps/admin/server.js, and apps/lms/server.js (CJS).
 */
'use strict';

const http = require('node:http');

let registered = false;

function isBenignConnectionError(err) {
  if (!err || typeof err !== 'object') return false;

  const code = typeof err.code === 'string' ? err.code : undefined;
  const message = typeof err.message === 'string' ? err.message : '';
  const name = typeof err.name === 'string' ? err.name : '';

  if (code === 'ECONNRESET' || code === 'EPIPE' || code === 'ECONNABORTED' || code === 'ERR_STREAM_PREMATURE_CLOSE') {
    return true;
  }
  if (name === 'AbortError' || name === 'CancelledError') return true;
  if (message === 'aborted' || message.toLowerCase().includes('aborted')) return true;

  return false;
}

/**
 * A benign disconnect must never take the server process down — not even
 * when a dependency defeats the server's own exception handler.
 *
 * Some bundled dependencies (Emscripten builds such as phonemizer, pulled in
 * by kokoro-js) register process-level handlers at import time:
 *   process.on('uncaughtException', (err) => { if (!(err instanceof TheirError)) throw err; });
 *   process.on('unhandledRejection', (err) => { throw err; });
 * Node invokes EVERY listener registered for these events. The server
 * wrapper's handler can classify an ECONNRESET / "aborted" disconnect as
 * benign and decline to exit, but a single foreign listener that rethrows
 * the same error turns it into a fatal process exit anyway (E2E run
 * 52486619118, shard 4/4: the LMS server logged "client disconnected during
 * response; request discarded" and then died with the fatal print rooted at
 * phonemizer.js:1; every later test failed with ERR_CONNECTION_REFUSED).
 *
 * The server owns its disconnect policy. Once the guards are installed,
 * every listener registered for 'uncaughtException' / 'unhandledRejection'
 * — already present or added later, e.g. by a lazily imported bundle — is
 * wrapped so that a throw made in reaction to a benign disconnect error is
 * contained (and logged) instead of going fatal. Listeners keep their full
 * semantics for every other error: a throw on a genuine fault still fails
 * the process fast, exactly as before.
 */
const FATAL_EVENTS = ['uncaughtException', 'unhandledRejection'];
const wrappedListeners = new Map(); // event -> Map<original, wrapped>
const containmentLogged = new Set();

function wrapFatalListener(event, listener) {
  if (typeof listener !== 'function') return listener;
  let perEvent = wrappedListeners.get(event);
  if (!perEvent) {
    perEvent = new Map();
    wrappedListeners.set(event, perEvent);
  }
  const existing = perEvent.get(listener);
  if (existing) return existing;
  const wrapped = function (...args) {
    try {
      return listener.apply(this, args);
    } catch (error) {
      if (isBenignConnectionError(args[0])) {
        if (!containmentLogged.has(listener)) {
          containmentLogged.add(listener);
          console.warn(
            '[connection-guards] contained a process-handler throw on a benign client disconnect; server stays up',
          );
        }
        return undefined;
      }
      throw error;
    }
  };
  perEvent.set(listener, wrapped);
  return wrapped;
}

function installProcessHandlerHardening() {
  // Wrap listeners that are already registered (e.g. a bundle evaluated
  // before the server entry installed the guards), preserving their order.
  for (const event of FATAL_EVENTS) {
    const current = process.listeners(event);
    if (!current.length) continue;
    process.removeAllListeners(event);
    for (const listener of current) {
      process.on(event, wrapFatalListener(event, listener));
    }
  }

  // Wrap every listener registered from now on.
  const originalOn = process.on.bind(process);
  const originalAddListener = process.addListener.bind(process);
  const originalPrependListener = process.prependListener.bind(process);
  const originalOnce = process.once.bind(process);
  const originalPrependOnceListener = process.prependOnceListener.bind(process);
  const originalRemoveListener = process.removeListener.bind(process);
  const originalOff = typeof process.off === 'function' ? process.off.bind(process) : null;

  const wrapRegistration = (original) => function (event, listener) {
    if (FATAL_EVENTS.includes(event)) {
      return original(event, wrapFatalListener(event, listener));
    }
    return original(event, listener);
  };
  process.on = wrapRegistration(originalOn);
  process.addListener = wrapRegistration(originalAddListener);
  process.prependListener = wrapRegistration(originalPrependListener);
  process.once = wrapRegistration(originalOnce);
  process.prependOnceListener = wrapRegistration(originalPrependOnceListener);

  const wrapRemoval = (original) => function (event, listener) {
    if (FATAL_EVENTS.includes(event)) {
      const wrapped = wrappedListeners.get(event)?.get(listener);
      if (wrapped) return original(event, wrapped);
    }
    return original(event, listener);
  };
  process.removeListener = wrapRemoval(originalRemoveListener);
  if (originalOff) process.off = wrapRemoval(originalOff);
}

function registerConnectionGuards() {
  if (registered) return;
  registered = true;

  const originalEmit = process.emit.bind(process);
  process.emit = function patchedEmit(event, ...args) {
    // Node treats false for uncaughtException as fatal. Let the server's
    // exception handler classify disconnects and fail on unexpected faults.
    if (event === 'unhandledRejection' && isBenignConnectionError(args[0])) {
      return false;
    }
    return originalEmit(event, ...args);
  };

  // Node emits an "aborted" ECONNRESET on IncomingMessage after a browser
  // cancels a streamed response. Next can remove the request listener while
  // unwinding that response, which otherwise makes EventEmitter throw and
  // terminates the production wrapper. Suppress only that known disconnect; real stream errors still surface normally.
  for (const prototype of [http.IncomingMessage.prototype, http.ServerResponse.prototype]) {
    if (prototype.__elevateConnectionGuardInstalled) continue;
    const emit = prototype.emit;
    prototype.emit = function guardedEmit(event, ...args) {
      if (
        event === 'error' &&
        isBenignConnectionError(args[0])
      ) {
        return false;
      }
      return emit.call(this, event, ...args);
    };
    Object.defineProperty(prototype, '__elevateConnectionGuardInstalled', {
      value: true,
      configurable: false,
      enumerable: false,
      writable: false,
    });
  }

  installProcessHandlerHardening();
}

module.exports = { isBenignConnectionError, registerConnectionGuards };
