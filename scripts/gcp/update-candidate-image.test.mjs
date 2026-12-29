import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInputs, stampTemplate, updateCandidateImage } from './update-candidate-image.mjs';

const COMMIT = 'a32aacdf' + '0'.repeat(32);
const IMAGE = 'us-central1-docker.pkg.dev/elegant-racer-299721/elevate/admin@sha256:' + 'b'.repeat(64);
const ENV = { CANDIDATE_SERVICE: 'elevate-admin-migration', CANDIDATE_IMAGE: IMAGE, CANDIDATE_COMMIT: COMMIT };

test('parseInputs derives the component and defaults', () => {
  const input = parseInputs(ENV);
  assert.equal(input.component, 'admin');
  assert.equal(input.region, 'us-central1');
  assert.equal(input.project, 'elegant-racer-299721');
});

test('parseInputs rejects a mutable image tag and a short commit', () => {
  assert.throws(() => parseInputs({ ...ENV, CANDIDATE_IMAGE: IMAGE.split('@')[0] + ':latest' }), /immutable/);
  assert.throws(() => parseInputs({ ...ENV, CANDIDATE_COMMIT: 'a32aacdf' }), /full immutable SHA/);
  assert.throws(() => parseInputs({ ...ENV, CANDIDATE_SERVICE: 'elevate-admin' }), /Exact managed/);
});

test('stampTemplate sets image and identity labels atomically, preserving other template fields', () => {
  const template = { containers: [{ image: 'old', resources: { limits: { cpu: '2' } } }], labels: { keep: 'yes' }, scaling: { maxInstanceCount: 2 } };
  const next = stampTemplate(template, { service: 'elevate-admin-migration', image: IMAGE, commit: COMMIT, component: 'admin', suffix: 'r' + COMMIT.slice(0, 8) + '-1-1' });
  assert.equal(next.containers[0].image, IMAGE);
  assert.equal(next.containers[0].resources.limits.cpu, '2');
  assert.deepEqual(next.labels, { keep: 'yes', commit: COMMIT, component: 'admin' });
  assert.equal(next.revision, 'elevate-admin-migration-ra32aacdf-1-1');
  assert.equal(next.scaling.maxInstanceCount, 2);
  assert.equal(template.containers[0].image, 'old');
});

function fakeApi() {
  const state = {
    service: {
      latestCreatedRevision: 'projects/p/locations/us-central1/services/elevate-admin-migration/revisions/elevate-admin-migration-00001-aaa',
      template: { containers: [{ image: 'old' }], labels: {} },
    },
    patchedTemplate: null,
    revision: null,
  };
  const fetcher = async (url, options = {}) => {
    const method = options.method || 'GET';
    if (method === 'PATCH') {
      state.patchedTemplate = JSON.parse(options.body).template;
      state.service.latestCreatedRevision = 'projects/p/locations/us-central1/services/elevate-admin-migration/revisions/elevate-admin-migration-00002-bbb';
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
  assert.equal(result.revision, 'elevate-admin-migration-00002-bbb');
  assert.equal(result.commit, COMMIT);
  assert.equal(state.patchedTemplate.labels.commit, COMMIT);
  assert.equal(state.patchedTemplate.containers[0].image, IMAGE);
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
