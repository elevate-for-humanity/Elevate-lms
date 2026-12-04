import assert from 'node:assert/strict';
import { it } from 'vitest';
import {
  enableStandalonePhoneSubscription,
  hasLocalStandalonePhoneSubscription,
} from '@/lib/phone/push-registration';

const origin = 'https://phone.elevateforhumanity.org';
const endpoint = 'https://push.example.test/fixture';

function phoneFixture() {
  const requests: Array<{url: string; init?: RequestInit}> = [];
  const lookedUp: string[] = [];
  let status = 200;
  let payload: unknown = { success: true };
  const registration = {
    scope: origin + '/phone/',
    active: { state: 'activated', scriptURL: origin + '/sw-phone.js' },
    pushManager: {
      getSubscription: async () => ({ toJSON: () => ({ endpoint }) }),
      subscribe: async () => { throw new Error('must reuse the subscription'); },
    },
  };
  const environment = {
    origin, pathname: '/phone/', permission: 'granted' as const,
    serviceWorker: {
      getRegistration: async (scope: string) => {
        lookedUp.push(scope);
        return registration as unknown as ServiceWorkerRegistration;
      },
    },
    fetch: (async (url: string, init?: RequestInit) => {
      requests.push({ url, init });
      return Response.json(payload, { status });
    }) as typeof fetch,
  };
  return { environment, registration, requests, lookedUp,
    respond: (next: number, body: unknown) => { status = next; payload = body; } };
}

it('a browser subscription surviving an account switch is only a local hint and never saved on reload', async () => {
  const f = phoneFixture();
  assert.equal(await hasLocalStandalonePhoneSubscription(false, undefined, f.environment), true);
  assert.equal(await hasLocalStandalonePhoneSubscription(false, undefined, f.environment), true);
  assert.equal(f.requests.length, 0, 'neither account may implicitly claim the browser endpoint');
});

it('after explicit opt-in, a failed save remains retryable and the same subscription is reused', async () => {
  const f = phoneFixture();
  const noNewKey = () => { throw new Error('must reuse existing browser endpoint'); };
  const enable = () => enableStandalonePhoneSubscription(new AbortController().signal, noNewKey, f.environment);
  f.respond(503, { error: 'backend unavailable' });
  await assert.rejects(enable(), /not registered on the server/);
  f.respond(200, { success: false });
  await assert.rejects(enable(), /not registered on the server/);
  f.respond(200, { success: true });
  assert.equal(await enable(), true);
  assert.deepEqual(f.lookedUp, Array(3).fill(origin + '/phone/'));
  assert.deepEqual(f.requests.map(({ url, init }) =>
    [url, init?.method, init?.credentials, init?.redirect, JSON.parse(String(init?.body)).endpoint]),
  Array.from({ length: 3 }, () => ['/api/notifications/device', 'POST', 'same-origin', 'error', endpoint]));
});

it('does not reconcile for read-only, missing permission, another app or origin, or a root worker', async () => {
  const f = phoneFixture();
  assert.equal(await hasLocalStandalonePhoneSubscription(true, undefined, f.environment), false);
  assert.equal(await hasLocalStandalonePhoneSubscription(false, undefined, { ...f.environment, permission: 'default' }), false);
  assert.equal(await hasLocalStandalonePhoneSubscription(false, undefined, { ...f.environment, pathname: '/admin/' }), false);
  assert.equal(await hasLocalStandalonePhoneSubscription(false, undefined, { ...f.environment, origin: 'https://unrelated.test' }), false);
  assert.equal(f.lookedUp.length, 0);
  f.registration.active.scriptURL = origin + '/sw-admin.js';
  assert.equal(await hasLocalStandalonePhoneSubscription(false, undefined, f.environment), false);
  assert.equal(f.requests.length, 0);
});

it('ignores a completed receipt following navigation teardown', async () => {
  const f = phoneFixture();
  const controller = new AbortController();
  const fetch = f.environment.fetch;
  f.environment.fetch = async (...args) => {
    const response = await fetch(...args);
    controller.abort();
    return response;
  };
  assert.equal(await enableStandalonePhoneSubscription(controller.signal, () => { throw new Error('no new key'); }, f.environment), false);
  assert.equal(f.requests[0].init?.signal, controller.signal);
});
