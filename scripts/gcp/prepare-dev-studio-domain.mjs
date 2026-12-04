import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const PROJECT = 'elegant-racer-299721';
const URL_MAP = 'elevate-public-routes';
const ADMIN = 'admin.elevateforhumanity.org';
const STUDIO = 'studio.elevateforhumanity.org';
const LEGACY_STUDIO = 'dev-studio.elevateforhumanity.org';

export function planStudioHostRoute(map) {
  const rules = map.hostRules ?? [];
  const owners = rules.filter(rule => rule.hosts.includes(ADMIN));
  assert.equal(owners.length, 1, 'Expected one exact Admin host rule');
  const owner = owners[0];
  const matchers = (map.pathMatchers ?? []).filter(matcher => matcher.name === owner.pathMatcher);
  assert.equal(matchers.length, 1, 'Expected one canonical Admin path matcher');
  assert.match(matchers[0].defaultService ?? '', /\/backendServices\/elevate-admin-backend$/, 'Unexpected default backend for Admin');
  const candidates = rules.filter(rule => rule.hosts.includes(STUDIO));
  assert.ok(candidates.length <= 1, 'Conflicting Studio host rules: review required');
  assert.ok(!candidates.length || candidates[0].pathMatcher === owner.pathMatcher, 'Studio has a different explicit backend: review required');
  return { host: STUDIO, matcher: owner.pathMatcher, existing: candidates.length === 1 };
}

export function hostAssignments(map) {
  return (map.hostRules ?? []).flatMap(rule => rule.hosts.map(host => [host, rule.pathMatcher]))
    .sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
}

const getPublic = (host, path, method = 'GET') => fetch(`https://${host}${path}`, {
  method, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(20_000),
});

export async function verifyDeployedAdmin(expectedCommit, get = getPublic) {
  assert.match(expectedCommit ?? '', /^[0-9a-f]{40}$/, 'An exact deployed Admin commit is required for --apply');
  const [health, manifestResponse, alias] = await Promise.all([
    get(ADMIN, '/api/health'), get(ADMIN, '/manifest-dev-studio.json'), get(LEGACY_STUDIO, '/'),
  ]);
  assert.equal(health.status, 200, 'Canonical Admin is not healthy');
  const identity = await health.json();
  assert.equal(identity.service, 'admin');
  assert.equal(identity.commit, expectedCommit, 'The expected Admin release is not serving');
  assert.equal(manifestResponse.status, 200, 'Canonical Studio manifest is unavailable');
  const manifest = await manifestResponse.json();
  assert.equal(manifest.id, 'org.elevateforhumanity.dev-studio');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/studio');
  assert.equal(manifest.scope, '/studio', 'The corrected manifest is not serving');
  assert.equal(alias.status, 307, 'The existing Studio alias did not use the new entry behavior');
  assert.equal(alias.headers.get('location'), `https://${LEGACY_STUDIO}/studio`);
}

function gcloud(args) {
  return execFileSync('gcloud', [...args, '--project=' + PROJECT, '--global', '--quiet', '--format=json'], {
    encoding: 'utf8', timeout: 90_000, stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function verifyHttps(expectedCommit) {
  const base = `https://${STUDIO}`;
  const get = path => getPublic(STUDIO, path);
  const [root, install, privateRoute, health] = await Promise.all([get('/'), get('/studio/install'), get('/studio'), get('/api/health')]);
  assert.equal(root.status, 307, 'Studio host did not open the Studio root');
  assert.equal(root.headers.get('location'), base + '/studio');
  assert.equal(install.status, 200, 'Studio install unavailable');
  assert.match(await install.text(), /manifest-dev-studio\.json/);
  assert.ok([302, 303, 307, 308].includes(privateRoute.status), 'Signed-out Studio must require sign-in');
  const login = new URL(privateRoute.headers.get('location') ?? '', base);
  assert.equal(login.origin, base);
  assert.equal(login.pathname, '/login');
  assert.equal(login.searchParams.get('redirect'), '/studio');
  assert.equal(health.status, 200);
  const identity = await health.json();
  assert.equal(identity.service, 'admin');
  assert.equal(identity.commit, expectedCommit, 'Studio is not serving the verified Admin release');
}

async function run() {
  const args = process.argv.slice(2);
  const apply = args.length === 2 && args[0] === '--apply' && /^--expected-commit=[0-9a-f]{40}$/.test(args[1]);
  assert.ok(!args.length || apply, 'Use no arguments for planning, or --apply --expected-commit=<Admin commit SHA>');
  const load = () => JSON.parse(gcloud(['compute', 'url-maps', 'describe', URL_MAP]));
  const before = load();
  const plan = planStudioHostRoute(before);
  if (!apply) {
    console.log(JSON.stringify({ mode: 'plan-only', ...plan }));
    return;
  }
  const expectedCommit = args[1].slice('--expected-commit='.length);
  await verifyDeployedAdmin(expectedCommit);
  // A valid HTTPS connection must already exist. Do not create DNS, certificates,
  // alternate backends or services from this narrowly scoped command.
  await getPublic(STUDIO, '/', 'HEAD');
  if (!plan.existing) {
    gcloud(['compute', 'url-maps', 'add-host-rule', URL_MAP, '--hosts=' + STUDIO, '--path-matcher-name=' + plan.matcher]);
  }
  const after = load();
  assert.ok(planStudioHostRoute(after).existing);
  assert.equal(after.defaultService, before.defaultService);
  assert.deepEqual(after.pathMatchers, before.pathMatchers);
  assert.deepEqual(hostAssignments(after).filter(([host]) => host !== STUDIO),
    hostAssignments(before).filter(([host]) => host !== STUDIO), 'Existing route changed');
  // Load balancer changes may require propagation before this strict probe passes.
  try {
    await verifyHttps(expectedCommit);
  } catch (error) {
    console.error('Host rule exists, but live acceptance is not verified:', error.message);
    process.exitCode = 1;
    return;
  }
  console.log(JSON.stringify({ mode: 'verify', host: STUDIO, matcher: plan.matcher, publicInstallAndPrivateStudio: 'verified' }));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  run().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
