import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync('public/sw-phone.js', 'utf8');
async function click(target, windows) {
  const handlers = {};
  const opened = [];
  const clients = { matchAll: async () => windows, openWindow: async url => opened.push(url) };
  vm.runInNewContext(source, { self: { location: { origin: 'https://admin.example.test' }, addEventListener: (name, handler) => handlers[name] = handler }, URL, clients });
  let pending;
  handlers.notificationclick({ notification: { close() {}, data: { url: target } }, waitUntil: promise => pending = promise });
  await pending;
  return opened;
}
test('call wake focuses Phone and leaves Admin and Mail windows alone', async () => {
  const visited = [];
  const window = path => ({ url: `https://admin.example.test${path}`, focus: async () => visited.push(`focus:${path}`), navigate: async url => visited.push(url) });
  assert.deepEqual(await click('/phone/dial-pad?wake=1', [window('/dashboard'), window('/mail'), window('/phone/inbox')]), []);
  assert.deepEqual(visited, ['focus:/phone/inbox', 'https://admin.example.test/phone/dial-pad?wake=1']);
});
test('call wake opens Phone when only sibling apps are open', async () => {
  const opened = await click('/phone/dial-pad?wake=1', [{ url: 'https://admin.example.test/mail', focus() { throw Error('must not focus Mail'); } }]);
  assert.deepEqual(opened, ['https://admin.example.test/phone/dial-pad?wake=1']);
});
test('notification destinations cannot leave the phone scope or origin', async () => {
  for (const target of ['https://attacker.example/', '/dashboard', 'http://[']) {
    assert.deepEqual(await click(target, []), ['https://admin.example.test/phone/dial-pad']);
  }
});
