import assert from 'node:assert/strict';
import test from 'node:test';
import { planStudioHostRoute } from './prepare-dev-studio-domain.mjs';

const studio = 'studio.elevateforhumanity.org';
const original = () => ({
  hostRules: [
    { hosts: ['admin.elevateforhumanity.org'], pathMatcher: 'admin' },
    { hosts: ['dev-studio.elevateforhumanity.org'], pathMatcher: 'admin' },
    { hosts: ['*'], pathMatcher: 'marketing' },
  ],
  pathMatchers: [{ name: 'admin', defaultService: 'global/backendServices/elevate-admin-backend' }],
});

test('adds only the new exact hostname to the existing Admin matcher', () => {
  assert.deepEqual(planStudioHostRoute(original()), {host: studio, matcher: 'admin', existing: false});
});

test('is idempotent once the Studio hostname is mapped to Admin', () => {
  const state = original();
  state.hostRules.push({ hosts: [studio], pathMatcher: 'admin' });
  assert.equal(planStudioHostRoute(state).existing, true);
});

test('refuses existing mappings to other services and unexpected Admin ownership', () => {
  const state = original();
  state.hostRules.push({ hosts: [studio], pathMatcher: 'marketing' });
  assert.throws(() => planStudioHostRoute(state), /different explicit backend/);
  state.pathMatchers[0].defaultService = 'global/backendServices/elevate-marketing-backend';
  assert.throws(() => planStudioHostRoute(state), /Unexpected default backend/);
  assert.throws(() => planStudioHostRoute({ ...state, hostRules: [] }), /Admin host rule/);
});
