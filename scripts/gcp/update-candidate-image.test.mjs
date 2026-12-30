import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInputs, parseGcloudFlags, applyMutations, stampTemplate, updateCandidateImage } from './update-candidate-image.mjs';

const COMMIT = 'a32aacdf' + '0'.repeat(32);
const IMAGE = 'us-central1-docker.pkg.dev/elegant-racer-299721/elevate/admin@sha256:' + 'b'.repeat(64);
const ENV = { CANDIDATE_SERVICE: 'elevate-admin', CANDIDATE_IMAGE: IMAGE, CANDIDATE_COMMIT: COMMIT };

test('parseInputs derives the component and defaults', () => {
  const input = parseInputs(ENV);
  assert.equal(input.component, 'admin');
  assert.equal(input.region, 'us-central1');
  assert.equal(input.project, 'elegant-racer-299721');
});

test('parseInputs accepts the clean post-rename service names', () => {
  for (const [service, component] of [['elevate-admin', 'admin'], ['elevate-lms', 'lms'], ['elevate-marketing', 'marketing'], ['elevate-store', 'store']]) {
    const input = parseInputs({ ...ENV, CANDIDATE_SERVICE: service });
    assert.equal(input.component, component);
  }
});

test('parseInputs rejects a mutable image tag and a short commit', () => {
  assert.throws(() => parseInputs({ ...ENV, CANDIDATE_IMAGE: IMAGE.split('@')[0] + ':latest' }), /immutable/);
  assert.throws(() => parseInputs({ ...ENV, CANDIDATE_COMMIT: 'a32aacdf' }), /full immutable SHA/);
  assert.throws(() => parseInputs({ ...ENV, CANDIDATE_SERVICE: 'elevate-admin-foo' }), /Exact managed/);
  assert.throws(() => parseInputs({ ...ENV, CANDIDATE_SERVICE: 'elevate-lms-paris-qa' }), /Exact managed/);
});

test('stampTemplate sets image and identity labels atomically, preserving other template fields', () => {
  const template = { containers: [{ image: 'old', resources: { limits: { cpu: '2' } } }], labels: { keep: 'yes' }, scaling: { maxInstanceCount: 2 } };
  const next = stampTemplate(template, { service: 'elevate-admin', image: IMAGE, commit: COMMIT, component: 'admin', suffix: 'r' + COMMIT.slice(0, 8) + '-1-1' });
  assert.equal(next.containers[0].image, IMAGE);
  assert.equal(next.containers[0].resources.limits.cpu, '2');
  assert.deepEqual(next.labels, { keep: 'yes', commit: COMMIT, component: 'admin' });
  assert.equal(next.revision, 'elevate-admin-ra32aacdf-1-1');
  assert.equal(next.scaling.maxInstanceCount, 2);
  assert.equal(template.containers[0].image, 'old');
});

test('parseGcloudFlags translates the marketing deploy flag set', () => {
  const mutations = parseGcloudFlags([
    '--cpu=1', '--memory=4Gi', '--max=3', '--max-instances=3', '--no-cpu-boost', '--timeout=1800',
    '--update-secrets=TAX_DATA_ENCRYPTION_KEY=elevate-marketing-tax-data-encryption-key:1',
    '--update-env-vars=INVICTA_PLAY_ACTIONS=true',
    '--remove-env-vars=GIT_SHA,GITHUB_SHA,NEXT_PUBLIC_GIT_SHA,NEXT_PUBLIC_COMMIT_SHA,NEXT_PUBLIC_BUILD_ID,NF_GIT_SHA,BUILD_TIMESTAMP',
    '--no-traffic', '--async', '--quiet',
  ]);
  assert.equal(mutations.cpu, '1');
  assert.equal(mutations.memory, '4Gi');
  assert.equal(mutations.maxInstanceCount, 3);
  assert.equal(mutations.startupCpuBoost, false);
  assert.equal(mutations.timeoutSeconds, 1800);
  assert.deepEqual(mutations.secretUpdates, [{ name: 'TAX_DATA_ENCRYPTION_KEY', secret: 'elevate-marketing-tax-data-encryption-key', version: '1' }]);
  assert.deepEqual(mutations.envUpdates, [{ name: 'INVICTA_PLAY_ACTIONS', value: 'true' }]);
  assert.deepEqual(mutations.envRemovals, ['GIT_SHA', 'GITHUB_SHA', 'NEXT_PUBLIC_GIT_SHA', 'NEXT_PUBLIC_COMMIT_SHA', 'NEXT_PUBLIC_BUILD_ID', 'NF_GIT_SHA', 'BUILD_TIMESTAMP']);
});

test('parseGcloudFlags translates probes, gen2 and env values containing =', () => {
  const mutations = parseGcloudFlags([
    '--execution-environment=gen2', '--no-cpu-boost', '--cpu=4', '--memory=8Gi', '--min=0', '--min-instances=0', '--max-instances=1',
    '--update-env-vars=STORE_ONLY_RUNTIME=true',
    '--startup-probe=httpGet.path=/api/ping,httpGet.port=3000,failureThreshold=24,periodSeconds=5,timeoutSeconds=5',
    '--liveness-probe=httpGet.path=/api/ping,httpGet.port=3000,failureThreshold=3,periodSeconds=30,timeoutSeconds=5',
  ]);
  assert.equal(mutations.executionEnvironment, 'EXECUTION_ENVIRONMENT_GEN2');
  assert.deepEqual(mutations.startupProbe, { httpGet: { path: '/api/ping', port: 3000 }, failureThreshold: 24, periodSeconds: 5, timeoutSeconds: 5 });
  assert.deepEqual(mutations.livenessProbe, { httpGet: { path: '/api/ping', port: 3000 }, failureThreshold: 3, periodSeconds: 30, timeoutSeconds: 5 });
  const lms = parseGcloudFlags(['--cpu=2', '--memory=4Gi', '--update-env-vars=NODE_OPTIONS=--max-old-space-size=2560']);
  assert.deepEqual(lms.envUpdates, [{ name: 'NODE_OPTIONS', value: '--max-old-space-size=2560' }]);
});

test('parseGcloudFlags fails closed on unknown or unsafe flags', () => {
  assert.throws(() => parseGcloudFlags(['--set-env-vars=A=1']), /Unsupported gcloud flag/);
  assert.throws(() => parseGcloudFlags(['--service-account=x@y.iam.gserviceaccount.com']), /Unsupported gcloud flag/);
  assert.throws(() => parseGcloudFlags(['--update-secrets=/mnt/key=secret:1']), /env-var form required/);
  assert.throws(() => parseGcloudFlags(['--cpu=abc']), /Malformed cpu/);
});

test('applyMutations updates env in place, appends new keys, and binds secrets', () => {
  const template = {
    containers: [{
      image: 'old',
      env: [
        { name: 'KEEP', value: '1' },
        { name: 'DROP', value: 'x' },
        { name: 'MODE', value: 'old' },
        { name: 'OLD_SECRET', valueSource: { secretKeyRef: { secret: 's1', version: '1' } } },
      ],
    }],
  };
  const mutations = parseGcloudFlags([
    '--update-env-vars=MODE=new,ADDED=yes', '--remove-env-vars=DROP',
    '--update-secrets=FRESH=some-secret:3', '--remove-secrets=OLD_SECRET',
  ]);
  const next = applyMutations(structuredClone(template), mutations);
  assert.deepEqual(next.containers[0].env, [
    { name: 'KEEP', value: '1' },
    { name: 'MODE', value: 'new' },
    { name: 'ADDED', value: 'yes' },
    { name: 'FRESH', valueSource: { secretKeyRef: { secret: 'some-secret', version: '3' } } },
  ]);
});

test('applyMutations refuses to remove a plaintext variable via --remove-secrets', () => {
  const template = { containers: [{ image: 'old', env: [{ name: 'PLAIN', value: 'x' }] }] };
  const mutations = parseGcloudFlags(['--remove-secrets=PLAIN']);
  assert.throws(() => applyMutations(structuredClone(template), mutations), /not secret-backed/);
});

function fakeApi() {
  const state = {
    service: {
      latestCreatedRevision: 'projects/p/locations/us-central1/services/elevate-admin/revisions/elevate-admin-00001-aaa',
      template: { containers: [{ image: 'old' }], labels: {} },
    },
    patchedTemplate: null,
    revision: null,
  };
  const fetcher = async (url, options = {}) => {
    const method = options.method || 'GET';
    if (method === 'PATCH') {
      state.patchedTemplate = JSON.parse(options.body).template;
      state.service.latestCreatedRevision = 'projects/p/locations/us-central1/services/elevate-admin/revisions/elevate-admin-00002-bbb';
      state.revision = {
        labels: { ...state.patchedTemplate.labels },
        containers: [{ image: state.patchedTemplate.containers[0].image }],
      };
      return { ok: true, status: 200, json: async () => ({}) };
    }
    if (url.includes('/revisions/')) return { ok: true, status: 200, json: async () => state.revision };
    return { ok: true, status: 200, json: async () => state.service };
  };
  return { fetcher, state };
}

test('updateCandidateImage stamps and verifies the new revision from the control plane', async () => {
  const { fetcher, state } = fakeApi();
  const result = await updateCandidateImage({ env: ENV, fetcher, token: () => 'test-token', pause: async () => {}, report: () => {} });
  assert.equal(result.revision, 'elevate-admin-00002-bbb');
  assert.equal(result.commit, COMMIT);
  assert.equal(state.patchedTemplate.labels.commit, COMMIT);
  assert.equal(state.patchedTemplate.containers[0].image, IMAGE);
});

test('updateCandidateImage carries flag mutations into the stamped template', async () => {
  const { fetcher, state } = fakeApi();
  const env = { ...ENV, CANDIDATE_GCLOUD_FLAGS: JSON.stringify(['--timeout=900', '--no-cpu-throttling', '--update-env-vars=AI_NARRATION_PROVIDER=kokoro']) };
  await updateCandidateImage({ env, fetcher, token: () => 'test-token', pause: async () => {}, report: () => {} });
  assert.equal(state.patchedTemplate.timeout, '900s');
  assert.equal(state.patchedTemplate.containers[0].resources.cpuIdle, false);
  assert.deepEqual(state.patchedTemplate.containers[0].env, [{ name: 'AI_NARRATION_PROVIDER', value: 'kokoro' }]);
});

test('updateCandidateImage accepts an already-stamped candidate on re-drive', async () => {
  // An earlier attempt stamped the template and created the candidate;
  // the re-drive's PATCH is a no-op, so no new revision ever appears.
  // The latest created revision is the candidate when its image digest
  // and identity labels match the stamp exactly.
  const state = {
    service: {
      latestCreatedRevision: 'projects/p/locations/us-central1/services/elevate-admin/revisions/elevate-admin-00002-bbb',
      template: { containers: [{ image: IMAGE }], labels: { commit: COMMIT, component: 'admin' } },
    },
    revision: { labels: { commit: COMMIT, component: 'admin' }, containers: [{ image: IMAGE }] },
  };
  const fetcher = async (url, options = {}) => {
    if ((options.method || 'GET') === 'PATCH') return { ok: true, status: 200, json: async () => ({}) };
    if (url.includes('/revisions/')) return { ok: true, status: 200, json: async () => state.revision };
    return { ok: true, status: 200, json: async () => state.service };
  };
  const result = await updateCandidateImage({ env: ENV, fetcher, token: () => 'test-token', pause: async () => {}, attempts: 3, report: () => {} });
  assert.equal(result.revision, 'elevate-admin-00002-bbb');
  assert.equal(result.commit, COMMIT);
});

test('updateCandidateImage surfaces a failed template update operation', async () => {
  const fetcher = async (url, options = {}) => {
    if ((options.method || 'GET') === 'PATCH') {
      return { ok: true, status: 200, json: async () => ({ name: 'projects/p/locations/us-central1/operations/op-1', done: false }) };
    }
    if (url.includes('/operations/')) {
      return { ok: true, status: 200, json: async () => ({ name: 'projects/p/locations/us-central1/operations/op-1', done: true, error: { status: 'FAILED_PRECONDITION', message: 'revision creation refused' } }) };
    }
    return { ok: true, status: 200, json: async () => ({ latestCreatedRevision: 'projects/p/locations/us-central1/services/elevate-admin/revisions/elevate-admin-00001-aaa', template: { containers: [{ image: 'old' }], labels: {} } }) };
  };
  await assert.rejects(
    updateCandidateImage({ env: ENV, fetcher, token: () => 'test-token', pause: async () => {}, attempts: 3, report: () => {} }),
    /template update operation failed: FAILED_PRECONDITION: revision creation refused/,
  );
});

test('updateCandidateImage fails closed when the revision label does not match', async () => {
  const { fetcher, state } = fakeApi();
  const tampered = async (url, options) => {
    const response = await fetcher(url, options);
    if ((options?.method || 'GET') === 'GET' && url.includes('/revisions/') && state.revision) {
      state.revision = { ...state.revision, labels: { commit: 'f'.repeat(40), component: 'admin' } };
    }
    return response;
  };
  await assert.rejects(
    updateCandidateImage({ env: ENV, fetcher: tampered, token: () => 'test-token', pause: async () => {}, report: () => {} }),
    /commit label does not match/,
  );
});
