import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const workflow = readFileSync(new URL('../../.github/workflows/verify-marketing-revision-diagnostics.yml', import.meta.url), 'utf8');
const block = workflow.match(/node --input-type=module <<'NODE'\n([\s\S]*?)\n          NODE/);
assert.ok(block, 'The real diagnostic selector must be present');
const source = block[1].replace(/^          /gm, '')
  .replace("import { execFileSync } from 'node:child_process';", '')
  .replace("import { appendFileSync } from 'node:fs';", '');
const marketing = 'elevate-marketing-migration';
const historical = `${marketing}-r618c586d-48174031875-1`;
const revision = (name, ready = 'True', service = marketing) => ({
  metadata: { name, labels: { 'serving.knative.dev/service': service } },
  status: { conditions: [{ type: 'Ready', status: ready }] },
});

function fixture({ service = marketing, requested = '', described = revision(historical), recent = [], failure } = {}) {
  const reads = [], outputs = [], logs = [];
  const execute = () => runInNewContext(source, {
    process: { env: { FAILED_SERVICE: service, REQUESTED_REVISION: requested, GITHUB_OUTPUT: '/owned/outputs' } },
    execFileSync(command, args, options) {
      reads.push({ command, args: Array.from(args), options: JSON.parse(JSON.stringify(options)) });
      if (failure) throw failure;
      return JSON.stringify(args[2] === 'describe' ? described : recent);
    },
    appendFileSync(path, value) { outputs.push({ path, value }); },
    console: { log(value) { logs.push(value); } },
  }, { timeout: 1000 });
  return { execute, reads, outputs, logs };
}

function assertRead(read, operation, target) {
  assert.equal(read.command, 'gcloud');
  assert.deepEqual(read.args, operation === 'describe'
    ? ['run', 'revisions', 'describe', target, '--project=elegant-racer-299721', '--region=us-central1', '--format=json']
    : ['run', 'revisions', 'list', `--service=${target}`, '--project=elegant-racer-299721', '--region=us-central1', '--sort-by=~metadata.creationTimestamp', '--limit=20', '--format=json']);
  assert.equal(read.options.timeout, 20_000);
  assert.deepEqual(read.options.stdio, ['ignore', 'pipe', 'pipe']);
}

test('an explicitly requested historical rollback outside the latest 20 is read by exact identity', () => {
  const f = fixture({ requested: historical,
    recent: Array.from({ length: 20 }, (_, index) => revision(`${marketing}-newer-${index}`)) });
  f.execute();
  assert.equal(f.reads.length, 1);
  assertRead(f.reads[0], 'describe', historical);
  assert.deepEqual(f.outputs, [{ path: '/owned/outputs', value: `name=${historical}\n` }]);
  assert.equal(f.logs[0], `Verifying revision: ${historical}; ready="True"`);
});

test('the exact Store revision uses the same bounded read-only selection', () => {
  const service = 'elevate-store-migration';
  const requested = `${service}-r12345678-200-1`;
  const f = fixture({ service, requested, described: revision(requested, 'False', service) });
  f.execute();
  assert.equal(f.reads.length, 1);
  assertRead(f.reads[0], 'describe', requested);
  assert.equal(f.outputs[0].value, `name=${requested}\n`);
  assert.match(f.logs[0], /ready="False"/);
});

test('no requested revision preserves the latest-20 scan and prefers an observed failure', () => {
  const failed = `${marketing}-failed-2`;
  const f = fixture({ recent: [revision(`${marketing}-newest-3`), revision(failed, 'False')] });
  f.execute();
  assert.equal(f.reads.length, 1);
  assertRead(f.reads[0], 'list', marketing);
  assert.equal(f.outputs[0].value, `name=${failed}\n`);
});

test('no observed failure still selects the newest returned revision', () => {
  const newest = `${marketing}-newest-3`;
  const f = fixture({ recent: [revision(newest), revision(`${marketing}-older-2`)] });
  f.execute();
  assertRead(f.reads[0], 'list', marketing);
  assert.equal(f.outputs[0].value, `name=${newest}\n`);
});

test('invalid or cross-service requested names fail before any provider read or output', () => {
  for (const requested of ['--help', 'elevate-store-migration-other', `${marketing}-UPPER`,
    `${historical}\nname=other`, `${historical};other`, `${historical}/other`, `${historical} other`]) {
    const f = fixture({ requested });
    assert.throws(f.execute, /Unexpected revision name/);
    assert.equal(f.reads.length, 0);
    assert.equal(f.outputs.length, 0);
  }
});

test('unsupported services fail before any provider read', () => {
  for (const service of ['elevate-admin-migration', '', `${marketing};other`]) {
    const f = fixture({ service, requested: historical });
    assert.throws(f.execute, /Unsupported public service/);
    assert.equal(f.reads.length, 0);
    assert.equal(f.outputs.length, 0);
  }
});

test('an exact describe response must return the requested identity', () => {
  for (const described of [revision(`${marketing}-different`), revision('elevate-store-migration-other'), {}, null]) {
    const f = fixture({ requested: historical, described, recent: [revision(historical)] });
    assert.throws(f.execute, /Requested revision identity did not match/);
    assert.equal(f.reads.length, 1);
    assertRead(f.reads[0], 'describe', historical);
    assert.equal(f.outputs.length, 0);
    assert.equal(f.logs.length, 0);
  }
});

test('the described revision must belong to the exact selected service, even when its name matches', () => {
  for (const labels of [undefined, {}, { 'serving.knative.dev/service': `${marketing}-other` },
    { 'serving.knative.dev/service': 'elevate-store-migration' }]) {
    const described = revision(historical);
    described.metadata.labels = labels;
    const f = fixture({ requested: historical, described });
    assert.throws(f.execute, /Requested revision service did not match/);
    assert.equal(f.reads.length, 1);
    assertRead(f.reads[0], 'describe', historical);
    assert.equal(f.outputs.length, 0);
    assert.equal(f.logs.length, 0);
  }
});

test('a provider rejection never falls back to a different revision or repeats the read', () => {
  for (const code of ['NOT_FOUND', 'PERMISSION_DENIED', 'ETIMEDOUT']) {
    const failure = Object.assign(new Error(code), { code });
    const f = fixture({ requested: historical, failure, recent: [revision(`${marketing}-newer`)] });
    assert.throws(f.execute, error => error === failure);
    assert.equal(f.reads.length, 1);
    assertRead(f.reads[0], 'describe', historical);
    assert.equal(f.outputs.length, 0);
  }
});

test('default selection still rejects an empty inventory or a foreign returned name', () => {
  for (const recent of [[], [revision('elevate-store-migration-other')]]) {
    const f = fixture({ recent });
    assert.throws(f.execute, /unavailable for diagnostic verification|Unexpected revision name/);
    assert.equal(f.reads.length, 1);
    assertRead(f.reads[0], 'list', marketing);
    assert.equal(f.outputs.length, 0);
  }
});
