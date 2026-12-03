import assert from 'node:assert/strict';
import test from 'node:test';
import { hostAssignments, planStudioHostRoute, verifyDeployedAdmin } from './prepare-dev-studio-domain.mjs';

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

test('keeps identical routing semantics when host rules are grouped differently', () => {
  const split = original();
  const grouped = original();
  grouped.hostRules[0].hosts.push(...grouped.hostRules.splice(1, 1)[0].hosts);
  assert.deepEqual(hostAssignments(grouped), hostAssignments(split));
});

test('accepts only the expected deployed Admin revision and corrected launch behavior', async () => {
  const expected = 'a'.repeat(40);
  const get = (overrides = {}) => async (_host, path) => path === '/api/health'
    ? Response.json({ service: 'admin', commit: overrides.commit ?? expected })
    : path === '/manifest-dev-studio.json'
      ? Response.json({ id: 'org.elevateforhumanity.dev-studio', display: 'standalone', start_url: '/studio', scope: overrides.scope ?? '/studio' })
      : new Response(null, { status: 307, headers: { location: 'https://dev-studio.elevateforhumanity.org' + (overrides.destination ?? '/studio') } });
  await verifyDeployedAdmin(expected, get());
  await assert.rejects(verifyDeployedAdmin(expected, get({ commit: 'b'.repeat(40) })), /not serving/);
  await assert.rejects(verifyDeployedAdmin(expected, get({ scope: '/studio/' })), /corrected manifest/);
  await assert.rejects(verifyDeployedAdmin(expected, get({ destination: '/dashboard' })), /Expected values/);
});
