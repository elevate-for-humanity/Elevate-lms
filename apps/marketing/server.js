import { createServer } from 'http';
import { parse } from 'url';
import next from 'next';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { registerConnectionGuards } = require('../../lib/server/register-connection-guards.cjs');
// Install the shared disconnect guards before anything else can register
// process handlers: a benign client abort (ECONNRESET / "aborted") must be
// handled at the server level and must never take this process down, even
// if a lazily imported dependency registers a rethrowing exception handler.
registerConnectionGuards();

const dev = process.env.NODE_ENV !== 'production';
const hostname = process.env.HOSTNAME || '0.0.0.0';
const port = parseInt(process.env.PORT || '3000', 10);

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

function isBenignDisconnect(error) {
  return error?.code === 'ECONNRESET'
    || error?.code === 'EPIPE'
    || error?.code === 'ECONNABORTED'
    || error?.name === 'AbortError'
    || error?.name === 'CancelledError'
    || error?.message === 'aborted';
}

function reportServerError(prefix, error) {
  if (isBenignDisconnect(error)) {
    console.warn(`[${prefix}] client disconnected during response; request discarded`);
    return true;
  }
  console.error(`[${prefix}] unhandled server error`, error);
  return false;
}

process.on('uncaughtException', (error) => {
  if (!reportServerError('marketing', error)) process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  if (!reportServerError('marketing', reason instanceof Error ? reason : new Error(String(reason)))) {
    process.exit(1);
  }
});

app.prepare().then(() => {
  const server = createServer((req, res) => {
    const parsedUrl = parse(req.url, true);
    req.on('aborted', () => {
      if (!res.writableEnded) res.destroy();
    });
    res.on('error', (error) => {
      if (!isBenignDisconnect(error)) console.error('[marketing] response stream error', error);
    });
    Promise.resolve(handle(req, res, parsedUrl)).catch((error) => {
      if (!isBenignDisconnect(error)) {
        console.error('[marketing] request handler failed', error);
        if (!res.headersSent) {
          res.statusCode = 500;
          res.end('Internal Server Error');
        } else if (!res.writableEnded) {
          res.destroy();
        }
      }
    });
  });

  server.on('clientError', (error, socket) => {
    if (!isBenignDisconnect(error)) console.error('[marketing] client error', error);
    socket.destroy();
  });

  server.listen(port, hostname, (err) => {
    if (err) throw err;
    console.info(`> Marketing ready on http://${hostname}:${port}`);
  });
});
