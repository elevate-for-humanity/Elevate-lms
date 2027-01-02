import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mintReleaseAppToken } from './release-app-token.mjs';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const secret = 'paris-engineer-github-private-key';
const accessPayload = JSON.stringify({
  name: `projects/484736877039/secrets/${secret}/versions/3`,
  payload: { data: Buffer.from(pem).toString('base64') },
});
const future = new Date(Date.now() + 3_600_000).toISOString();

function fakes({ installation = { app_id: 5477907, id: 12345, suspended_at: null },
  issued = { token: 'ghs_' + 'x'.repeat(30), expires_at: future, permissions: { contents: 'read', actions: 'write' } } } = {}) {
  const calls = [];
  return {
    calls,
    run: () => accessPayload,
    request: async (url, init = {}) => {
      calls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : undefined });
      const respond = value => ({ ok: true, status: 200, json: async () => value });
      if (url.endsWith('/installation')) return respond(installation);
      if (url.endsWith('/access_tokens')) return respond(issued);
      if (url.endsWith('/git/ref/heads/main')) return respond({ object: { sha: 'a'.repeat(40) } });
      throw Error('unexpected ' + url);
    },
  };
}

test('mints a downscoped installation token for the release train', async () => {
  const f = fakes();
  const token = await mintReleaseAppToken({ run: f.run, request: f.request });
  assert.equal(token, 'ghs_' + 'x'.repeat(30));
  const mint = f.calls.find(c => c.url.endsWith('/access_tokens'));
  assert.deepEqual(mint.body, { repositories: ['Elevate-lms'], permissions: { contents: 'write', actions: 'write' } });
});

test('refuses a foreign or suspended installation', async () => {
  const wrong = fakes({ installation: { app_id: 999, id: 1, suspended_at: null } });
  await assert.rejects(mintReleaseAppToken({ run: wrong.run, request: wrong.request }), /RELEASE_APP_INSTALLATION_INVALID/);
  const suspended = fakes({ installation: { app_id: 5477907, id: 1, suspended_at: '2026-01-01T00:00:00Z' } });
  await assert.rejects(mintReleaseAppToken({ run: suspended.run, request: suspended.request }), /RELEASE_APP_INSTALLATION_INVALID/);
});

test('refuses a token without dispatch permission or already expiring', async () => {
  const noActions = fakes({ issued: { token: 'ghs_' + 'x'.repeat(30), expires_at: future, permissions: { contents: 'read', actions: 'read' } } });
  await assert.rejects(mintReleaseAppToken({ run: noActions.run, request: noActions.request }), /RELEASE_APP_PERMISSIONS_REQUIRED/);
  const expiring = fakes({ issued: { token: 'ghs_' + 'x'.repeat(30), expires_at: new Date(Date.now() + 30_000).toISOString(), permissions: { contents: 'read', actions: 'write' } } });
  await assert.rejects(mintReleaseAppToken({ run: expiring.run, request: expiring.request }), /RELEASE_APP_TOKEN_INVALID/);
});

test('refuses an invalid secret name before any access', async () => {
  const f = fakes();
  await assert.rejects(mintReleaseAppToken({ run: f.run, request: f.request, secret: 'bad name!' }), /RELEASE_APP_SECRET_NAME_INVALID/);
  assert.equal(f.calls.length, 0);
});

test('maps Google secret access denial to its named code', async () => {
  const f = fakes();
  const denied = () => { const e = new Error('nope'); e.code = 'permission_denied'; throw e; };
  await assert.rejects(mintReleaseAppToken({ run: denied, request: f.request }), /RELEASE_APP_SECRET_ACCESS_DENIED/);
});
