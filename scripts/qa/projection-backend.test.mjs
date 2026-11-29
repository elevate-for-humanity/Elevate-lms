import test from 'node:test';
import assert from 'node:assert/strict';
import {projectionBackend} from './projection-backend.mjs';

const qa = {CI_SUPABASE_PROJECTION_QA: 'true', CI_SUPABASE_PROJECTION_KEY: 'sb_publishable_synthetic'};
test('QA cannot fall through to production credentials or origin', () => {
  const backend = projectionBackend({...qa, SUPABASE_URL: 'https://production.example',
    SUPABASE_SERVICE_ROLE_KEY: 'production-secret'}, 'https://production.example');
  assert.equal(backend.base, 'https://isdgjcdabhxxozarmxta.supabase.co');
  assert.deepEqual(backend.headers, {apikey: 'sb_publishable_synthetic'});
  assert.throws(() => projectionBackend({...qa, CI_SUPABASE_PROJECTION_KEY: '',
    SUPABASE_SERVICE_ROLE_KEY: 'production-secret'}), /credentials are required/);
});
test('QA refuses privileged keys before sending a request and supports public legacy anon keys', () => {
  const jwt = role => 'header.' + Buffer.from(JSON.stringify({role})).toString('base64url') + '.signature';
  for (const key of ['sb_secret_test', jwt('service_role'), jwt('authenticated'), 'malformed'])
    assert.throws(() => projectionBackend({...qa, CI_SUPABASE_PROJECTION_KEY: key}), /publishable or legacy anon/);
  assert.equal(projectionBackend({...qa, CI_SUPABASE_PROJECTION_KEY: jwt('anon')}).key, jwt('anon'));
});
test('trusted production probes retain their service credential and configured origin', () => {
  assert.deepEqual(projectionBackend({SUPABASE_URL: 'https://production.example', SUPABASE_SERVICE_ROLE_KEY: 'test'}), {
    qa:false, base:'https://production.example', key:'test', headers:{apikey:'test', Authorization:'Bearer test'},
  });
});
