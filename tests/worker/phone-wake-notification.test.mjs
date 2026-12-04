import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

for (const workerPath of ['public/sw-phone.js', 'apps/admin/public/sw-phone.js']) {
  for (const state of ['focused dial pad without SIP', 'focused settings', 'minimized', 'closed or locked']) {
    test(`${workerPath}: incoming wake remains visible with ${state}`, async () => {
      const listeners = new Map();
      const shown = [];
      const windows = state === 'closed or locked' ? [] : [{
        url: `https://admin.elevateforhumanity.org/phone/${state === 'focused settings' ? 'settings' : 'dial-pad'}`,
        focused: state.startsWith('focused'),
        visibilityState: state === 'minimized' ? 'hidden' : 'visible',
      }];
      const context = {
        URL,
        clients: { matchAll: async () => windows },
        registration: { showNotification: async (...args) => shown.push(args) },
        addEventListener: (name, listener) => listeners.set(name, listener),
      };
      context.self = context;
      vm.runInNewContext(readFileSync(workerPath, 'utf8'), context);
      let completion;
      listeners.get('push')({
        data: { json: () => ({ title: 'Incoming call', data: { type: 'incoming_call', callId: 'call-1' } }) },
        waitUntil: promise => { completion = promise; },
      });
      await completion;
      assert.equal(shown.length, 1);
      assert.equal(shown[0][1].tag, 'incoming-call-call-1');
      assert.equal(shown[0][1].requireInteraction, true);
      assert.equal(shown[0][1].data.type, 'incoming_call');
    });
  }
}

test('the production phone worker matches its canonical source', () => {
  assert.equal(readFileSync('apps/admin/public/sw-phone.js', 'utf8'), readFileSync('public/sw-phone.js', 'utf8'));
});

for (const outcome of ['rejects', 'returns null', 'cannot navigate', 'navigates', 'already at target']) {
  test(`notification click reaches the wake page when the existing window ${outcome}`, async () => {
    const listeners = new Map();
    const opened = [];
    const navigated = [];
    const target = 'https://admin.elevateforhumanity.org/phone/dial-pad?wake=1';
    const existing = {
      url: outcome === 'already at target' ? target : 'https://admin.elevateforhumanity.org/phone/settings',
      focus: async () => {},
    };
    if (outcome !== 'cannot navigate') {
      existing.navigate = async url => {
        navigated.push(url);
        if (outcome === 'rejects') throw new Error('Window closed');
        return outcome === 'returns null' ? null : existing;
      };
    }
    const context = {
      URL,
      location: { origin: new URL(target).origin },
      clients: { matchAll: async () => [existing], openWindow: async url => opened.push(url) },
      addEventListener: (name, listener) => listeners.set(name, listener),
    };
    context.self = context;
    vm.runInNewContext(readFileSync('public/sw-phone.js', 'utf8'), context);
    let completion;
    listeners.get('notificationclick')({
      notification: { close() {}, data: { url: '/phone/dial-pad?wake=1' } },
      waitUntil: promise => { completion = promise; },
    });
    await completion;
    assert.deepEqual(opened, ['rejects', 'returns null', 'cannot navigate'].includes(outcome) ? [target] : []);
    assert.deepEqual(navigated, ['cannot navigate', 'already at target'].includes(outcome) ? [] : [target]);
  });
}
