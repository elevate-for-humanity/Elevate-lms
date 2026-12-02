import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

// Execute the actual CREATE existence guard with a mocked repository read.
const source = readFileSync(new URL('../../lib/devstudio/paris-code-engineer.ts', import.meta.url), 'utf8');
const start = source.indexOf('let exists = false;');
const end = source.indexOf('if (exists)', start);
assert.ok(start >= 0 && end > start);
const probe = new Function('readFile', 'action', 'branch',
  'return (async () => {' + source.slice(start,end) + '; return exists; })();');
const action = {path:'lib/producer.ts'};
const branch = 'repair/example';
const failing = error => () => probe(async () => {throw error;}, action, branch);

test('an authenticated existing file blocks CREATE', async () => {
  assert.equal(await probe(async (path, ref) => {
    assert.equal(path, action.path); assert.equal(ref, branch); return {};
  }, action, branch), true);
});
test('only an explicit Contents API 404 allows a missing file', async () => {
  assert.equal(await failing(Error('GitHub API 404 for /contents/lib/producer.ts?ref=repair%2Fexample: Not Found'))(), false);
});
test('a path containing digits 404 does not suppress a provider failure', async () => {
  const error = Error('GitHub API 403 for /contents/lib/error404.ts: Forbidden');
  await assert.rejects(failing(error), e => e === error);
});
test('provider diagnostics mentioning 404 never authorize a create', async () => {
  for (const error of [
    Error('GitHub API 429 for /contents/lib/producer.ts: provider message: previous request 404'),
    Error('GitHub API 503 for /contents/lib/producer.ts: provider message: GitHub API 404'),
    Error('connect ETIMEDOUT 404'),
    Error('GitHub API 404 for /actions/runs/5: Not Found'),
    Error('Repository path is not allowed. [DENIED_PROTECTED]'),
    'GitHub API 404 for /contents/lib/producer.ts'
  ]) await assert.rejects(failing(error), e => e === error);
});
