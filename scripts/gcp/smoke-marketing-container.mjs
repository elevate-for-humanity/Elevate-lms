// Branch refreshed to pick up main (71e31a22): /apply/student E2E fix + Dockerfile.google-lms.
// Branch refreshed to pick up main (dbe7a427): fresh CI after E2E shard 3/4 environment failure on the 433802fb base.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { assertStorePageChrome } from './store-page-contract.mjs';
import { fetchSmoke } from './smoke-fetch.mjs';
import { smokeProbe } from './smoke-probe.mjs';
// The Store smoke is intentionally dependency-free on the host runner.
// Only Marketing needs the homepage HTML parser (Cheerio).

const sha = process.env.RELEASE_PINNED_SHA??process.env.GITHUB_SHA;
assert.match(sha ?? '', /^[a-f0-9]{40}$/);
const component = process.env.COMPONENT || 'marketing';
assert.ok(['marketing','store'].includes(component));
const image = `elevate-${component}:${sha}`;
const name = `${component}-smoke-${process.env.GITHUB_RUN_ID || process.pid}`;
const docker = (args, timeout=30000) => execFileSync('docker', args, { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
let started = false;
// A timed-out Docker launch may still have created the named container.
let containerCreateAttempted = false;
let phase = 'image-content-check';
let lastStartupObservation = 'not_checked';
const phaseStart = Date.now();
const reportPhase = label => {
  phase = label;
  console.log(`Marketing smoke phase=${label} elapsed_ms=${Date.now()-phaseStart}`);
};
try {
  reportPhase('start-local-container');
  containerCreateAttempted = true;
  // Reuse the same final-image container for content inspection and HTTP acceptance.
  // This avoids a redundant cold image launch on the resource-constrained runner.
  docker(['run', '-d', '--name', name, '-p', '127.0.0.1::3000',
    '--env', 'PORT=3000', '--env', 'HOSTNAME=0.0.0.0',
    '--env', `K_SERVICE=elevate-${component}-migration`,
    '--env', `STORE_ONLY_RUNTIME=${component === 'store'}`,
    '--env', 'NEXT_PUBLIC_SUPABASE_URL', '--env', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', image], 90000);
  started = true;
  // Resolve dependencies and assets inside the final image, as its runtime user.
  reportPhase('image-content-check');
  docker(['exec', name, 'node', '-e', `
    const fs=require('fs');
    for(const file of ['/app/apps/marketing/server.js','/app/apps/marketing/.next/BUILD_ID','/app/apps/marketing/public/version.json','/app/apps/marketing/public/data/hero-banners.json']) {
      if(!fs.statSync(file).size) throw new Error('Missing runtime file: '+file);
    }
    for(const pkg of ['next','react','react-dom','styled-jsx/style']) require.resolve(pkg,{paths:['/app/apps/marketing']});
    const version=JSON.parse(fs.readFileSync('/app/apps/marketing/public/version.json','utf8'));
    if(version.commit!==process.env.GIT_SHA) throw new Error('Packaged version mismatch');
  `], 90000);
  const port = docker(['port', name, '3000/tcp']).split(':').at(-1);
  assert.match(port, /^\d+$/);
  const root = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 120000;
  reportPhase('local-ping-startup');
  let startupAttempts = 0;
  let ready = false;
  while (Date.now() < deadline) {
    assert.equal(docker(['inspect', '--format={{.State.Running}}', name]), 'true', 'Container exited during startup');
    startupAttempts++;
    try {
      const {status,body} = await fetchSmoke(root + '/api/ping', {redirect:'manual'}, 5000);
      ready = status === 200 && body.ok === true && body.service === component && body.commit === sha;
      lastStartupObservation = ready ? 'ready' : 'contract_not_ready';
      if (ready) break;
    } catch (error) {
      lastStartupObservation = error?.headersReceived === true
        ? 'post_header_response_error' : 'connection_or_pre_header_timeout';
    }
    if (startupAttempts === 1 || startupAttempts % 5 === 0) {
      console.log(`Marketing smoke startup attempts=${startupAttempts} result=${lastStartupObservation} elapsed_ms=${Date.now()-phaseStart}`);
    }
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  assert.ok(ready, `Packaged server did not start within 120 seconds; last=${lastStartupObservation}`);
  reportPhase('multi-host-health-probes');
  // Diagnose and bound intermittent localhost response stalls on a freshly
  // unpacked image. Contract mismatches, non-200 HTTP and wrong SHA still fail.
  const probe = (url, options={}, timeoutMs=10000, type='json') =>
    smokeProbe(url, options, timeoutMs, type, {
      report: ({path, host, attempt}) => console.log(
        `Marketing smoke: ${component} ${path} host=${host} attempt=${attempt}/3`,
      ),
    });
  for (const host of ['169.254.1.1:3000', '10.0.0.2:3000', 'customer.example', 'acme.app.elevateforhumanity.org']) {
    for (const path of ['/api/ping', '/api/ready', '/api/health']) {
      const {status,body} = await probe(root + path, {headers:{host},redirect:'manual'}, 10000);
      if (path === '/api/health') assert.ok([200,503].includes(status), 'Dependency health must return its real status');
      else assert.equal(status, 200, `${host}${path} must reach the service endpoint`);
      assert.equal(body.service, component);
      assert.equal(body.commit, sha);
      assert.equal(path === '/api/ping' ? body.ok : body.ready, true);
    }
  }
  reportPhase('version-and-packaged-assets');
  const runtimeVersion = await probe(root + '/api/version', {}, 10000);
  assert.equal(runtimeVersion.status, 200);
  const identity = runtimeVersion.body;
  assert.equal(identity.service, component);
  assert.equal(identity.commitSha, sha);
  const version = await probe(root + '/version.json', {}, 10000);
  assert.equal(version.status, 200);
  const packagedVersion = version.body;
  assert.equal(packagedVersion.commit, sha);
  assert.equal(packagedVersion.service, component);
  if (component === 'marketing') {
    reportPhase('homepage-render');
    const home = await probe(root + '/', {}, 20000, 'text');
    assert.equal(home.status, 200, 'Packaged homepage must render');
    const { assertHomepageHostShopContract } = await import('./homepage-content.mjs');
    assertHomepageHostShopContract(home.body);
  }
  if (component === 'store') {
    // Exercise the packaged pages: source-level rendering tests cannot detect a
    // Store image that accidentally prerendered the shared Marketing chrome.
    for (const path of ['/store', '/login', '/privacy', '/terms-of-service', '/security-and-data-protection']) {
      const {status,body:html} = await probe(root + path, {headers:{host:'store.elevateforhumanity.org'},redirect:'manual'}, 20000, 'text');
      assert.equal(status, 200, `Store page ${path} must be served locally`);
      assertStorePageChrome(html, path);
    }
  }
  console.log('Final Marketing image dependencies, assets, startup and internal-host health routing verified.');
} catch (error) {
  // Do not export raw application logs or runtime environment values from CI.
  console.error(`Marketing smoke failure phase=${phase} elapsed_ms=${Date.now()-phaseStart} startup_last=${lastStartupObservation}`);
  console.error('Marketing container smoke test failed:', error.message);
  if (started) {
    try { console.error('Container state:', docker(['inspect', '--format={{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}}', name], 15000)); }
    catch { console.error('Container state unavailable'); }
    try {
      console.error('Container resource snapshot:', docker(['stats', '--no-stream', '--format', 'cpu={{.CPUPerc}} memory={{.MemUsage}}', name]));
    } catch { console.error('Container resource snapshot unavailable'); }
  }
  process.exitCode = 1;
} finally {
  if (containerCreateAttempted) {
    // Run cleanup even if docker run timed out after creating the named container.
    try { docker(['rm', '-f', name], 60000); }
    catch (error) {
      if (!/No such container/i.test(String(error?.stderr ?? error?.message ?? ''))) {
        console.error('Smoke container cleanup failed');
        process.exitCode = 1;
      }
    }
  }
}

