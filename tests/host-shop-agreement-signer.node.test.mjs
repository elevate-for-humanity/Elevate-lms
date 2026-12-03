import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const route = readFileSync(new URL('../apps/lms/app/host-shop/onboarding/content-agreement/page.tsx', import.meta.url), 'utf8');
const helper = route.slice(route.indexOf('async function agreementSignerStatus'), route.indexOf('async function sign(form'));
const evaluate = new Function('return (' + helper.replace(': Awaited<ReturnType<typeof requireCurrentHostShopPartner>>', '') + ')')();
test('agreement signer is scoped to the exact active shop account and rejects previews, supervisors and failed lookups', async () => {
  for (const [preview, data, error, outcome] of [[true,null,null,'preview'],[false,{role:'owner'},null,'authorized'],[false,{role:'partner_admin'},null,'authorized'],[false,null,null,'owner_required'],[false,null,new Error('db down'),'unavailable']]) {
    const calls = [];
    const query = {};
    for (const method of ['from','select','eq','in']) query[method] = (...args) => { calls.push([method, ...args]); return query; };
    query.maybeSingle = async () => ({ data, error });
    const result = await evaluate({ isPlatformAdmin: preview, db: query, user: { id: 'actor' }, partner: { id: 'exact-shop' } });
    assert.equal(result,outcome);
    if (preview) assert.deepEqual(calls,[]);
    else {
      assert.ok(calls.some(call => call.join(':') === 'eq:partner_id:exact-shop'));
      assert.ok(calls.some(call => call.join(':') === 'eq:user_id:actor'));
      assert.ok(calls.some(call => call.join(':') === 'eq:status:active'));
      assert.deepEqual(calls.find(call => call[0] === 'in')[2],['owner','partner_admin','admin']);
    }
  }
});
test('both the form and the signature writer use the same decision', () => {
  assert.match(route, /const status = await agreementSignerStatus\(ctx\)/);
  assert.match(route, /if \(status !== 'authorized'\) redirect/);
  assert.match(route, /const signerStatus = receipt \? null : await agreementSignerStatus\(ctx\)/);
  assert.match(route, /signerStatus !== 'authorized' \?/);
});
