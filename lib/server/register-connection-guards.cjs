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

function registerConnectionGuards() {
  if (registered) return;
  registered = true;

  const originalEmit = process.emit.bind(process);
  process.emit = function patchedEmit(event, ...args) {
    if (event === 'uncaughtException' && isBenignConnectionError(args[0])) {
      return false;
    }
    if (event === 'unhandledRejection' && isBenignConnectionError(args[0])) {
      return false;
    }
    return originalEmit(event, ...args);
  };

  // Node emits an "aborted" ECONNRESET on IncomingMessage after a browser
  // cancels a streamed response. Next can remove the request listener while
  // unwinding that response, which otherwise makes EventEmitter throw and
  // terminates the production wrapper. Suppress only that known disconnect
  // when no listener remains; real stream errors still surface normally.
  for (const prototype of [http.IncomingMessage.prototype, http.ServerResponse.prototype]) {
    if (prototype.__elevateConnectionGuardInstalled) continue;
    const emit = prototype.emit;
    prototype.emit = function guardedEmit(event, ...args) {
      if (
        event === 'error' &&
        this.listenerCount('error') === 0 &&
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
}

module.exports = { isBenignConnectionError, registerConnectionGuards };
