import { createServer } from 'http';
import { parse } from 'url';
import next from 'next';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { isBenignConnectionError, registerConnectionGuards } = require('../../lib/server/register-connection-guards.cjs');
registerConnectionGuards();

const dev = process.env.NODE_ENV !== 'production';
const hostname = process.env.HOSTNAME || '0.0.0.0';
const port = parseInt(process.env.PORT || '3002', 10);

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

function isBenignDisconnect(error) {
  return error?.code === 'ECONNRESET'
    || isBenignConnectionError(error)
    || error?.code === 'ECONNABORTED'
    || error?.name === 'CancelledError';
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
  if (!reportServerError('lms', error)) process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  if (!reportServerError('lms', reason instanceof Error ? reason : new Error(String(reason)))) {
    process.exit(1);
  }
});

app.prepare().then(() => {
  const server = createServer((req, res) => {
    const parsedUrl = parse(req.url, true);
    req.on('aborted', () => {
      if (!res.writableEnded) res.destroy();
    });
    req.on('error', (error) => {
      if (!isBenignDisconnect(error)) console.error('[lms] request stream error', error);
    });
    res.on('error', (error) => {
      if (!isBenignDisconnect(error)) console.error('[lms] response stream error', error);
    });
    Promise.resolve(handle(req, res, parsedUrl)).catch((error) => {
      if (!isBenignDisconnect(error)) {
        console.error('[lms] request handler failed', error);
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
    if (!isBenignDisconnect(error)) console.error('[lms] client error', error);
    socket.destroy();
  });

  server.listen(port, hostname, (err) => {
    if (err) throw err;
    console.info(`> LMS ready on http://${hostname}:${port}`);
  });
});

// Connection-abort guards are installed before Next starts.
