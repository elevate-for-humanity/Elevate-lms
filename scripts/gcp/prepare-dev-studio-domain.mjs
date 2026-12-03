import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const PROJECT = 'elegant-racer-299721';
const URL_MAP = 'elevate-public-routes';
const ADMIN = 'admin.elevateforhumanity.org';
const STUDIO = 'studio.elevateforhumanity.org';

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

function gcloud(args) {
  return execFileSync('gcloud', [...args, '--project=' + PROJECT, '--global', '--quiet', '--format=json'], {
    encoding: 'utf8', timeout: 90_000, stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function verifyHttps() {
  const base = `https://${STUDIO}`;
  const get = path => fetch(base + path, {
    redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(20_000),
  });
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
  assert.equal((await health.json()).service, 'admin');
}

async function run() {
  assert.ok(process.argv.slice(2).every(arg => arg === '--apply'), 'Use only --apply (omit for read-only planning)');
  const load = () => JSON.parse(gcloud(['compute', 'url-maps', 'describe', URL_MAP]));
  const before = load();
  const plan = planStudioHostRoute(before);
  if (!process.argv.includes('--apply')) {
    console.log(JSON.stringify({ mode: 'plan-only', ...plan }));
    return;
  }
  // A valid HTTPS connection must already exist. Do not create DNS, certificates,
  // alternate backends or services from this narrowly scoped command.
  await fetch(`https://${STUDIO}/`, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(20_000) });
  if (!plan.existing) {
    gcloud(['compute', 'url-maps', 'add-host-rule', URL_MAP, '--hosts=' + STUDIO, '--path-matcher-name=' + plan.matcher]);
  }
  const after = load();
  assert.ok(planStudioHostRoute(after).existing);
  assert.equal(after.defaultService, before.defaultService);
  assert.deepEqual(after.pathMatchers, before.pathMatchers);
  for (const rule of before.hostRules) {
    assert.ok(after.hostRules.some(actual => JSON.stringify(actual) === JSON.stringify(rule)), 'Existing route changed');
  }
  // Load balancer changes may require propagation before this strict probe passes.
  try {
    await verifyHttps();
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
