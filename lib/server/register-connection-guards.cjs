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

  // Node 24 can surface this exact undici/WHATWG stream error when a client
  // disconnects while Next is unwinding an aborted response. It is the
  // follow-on exception to ECONNRESET, not an application failure. Keep the
  // match exact so unrelated TypeErrors still fail closed.
  if (message.includes('controller[kState].transformAlgorithm is not a function')) return true;

  return false;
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
}

module.exports = { isBenignConnectionError, registerConnectionGuards };
