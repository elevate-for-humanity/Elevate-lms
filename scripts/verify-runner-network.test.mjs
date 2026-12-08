import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateNetworkReport,
  runNetworkPreflight,
  INFRASTRUCTURE_FAILURE_MESSAGE,
} from './verify-runner-network.mjs';

const healthyReport = () => ({
  resolution: {
    'github.com': { system: true, dohGoogle: false, dohCloudflare: false },
    'api.github.com': { system: true, dohGoogle: false, dohCloudflare: false },
    'registry.npmjs.org': { system: true, dohGoogle: false, dohCloudflare: false },
  },
  https: {
    'api.github.com': { system: true, doh: false },
    'registry.npmjs.org': { system: true, doh: false },
  },
});

test('healthy runner: every system path ok -> pass, no warnings', () => {
  const verdict = evaluateNetworkReport(healthyReport());
  assert.equal(verdict.ok, true);
  assert.deepEqual(verdict.warnings, []);
  assert.deepEqual(verdict.failures, []);
});

test('system resolver fails but DoH rescues a host -> pass with a warning naming the failed path', () => {
  const report = healthyReport();
  report.resolution['registry.npmjs.org'] = { system: false, dohGoogle: true, dohCloudflare: false };
  const verdict = evaluateNetworkReport(report);
  assert.equal(verdict.ok, true);
  assert.deepEqual(verdict.failures, []);
  assert.equal(verdict.warnings.length, 1);
  assert.match(verdict.warnings[0], /registry\.npmjs\.org/);
  assert.match(verdict.warnings[0], /system resolver failed/);
  assert.match(verdict.warnings[0], /dns\.google/);
});

test('a host that fails every resolution path -> fail', () => {
  const report = healthyReport();
  report.resolution['github.com'] = { system: false, dohGoogle: false, dohCloudflare: false };
  const verdict = evaluateNetworkReport(report);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.failures.length, 1);
  assert.match(verdict.failures[0], /github\.com/);
});

test('an HTTPS endpoint unreachable via both paths -> fail', () => {
  const report = healthyReport();
  report.https['registry.npmjs.org'] = { system: false, doh: false };
  const verdict = evaluateNetworkReport(report);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.failures.length, 1);
  assert.match(verdict.failures[0], /registry\.npmjs\.org/);
});

test('HTTPS via system DNS fails but DoH-resolved addresses reach it -> pass with warning', () => {
  const report = healthyReport();
  report.https['api.github.com'] = { system: false, doh: true };
  const verdict = evaluateNetworkReport(report);
  assert.equal(verdict.ok, true);
  assert.equal(verdict.warnings.length, 1);
  assert.match(verdict.warnings[0], /GitHub API/);
});

test('missing report sections are treated as total failure, not a crash', () => {
  const verdict = evaluateNetworkReport({});
  assert.equal(verdict.ok, false);
  assert.equal(verdict.failures.length, 5);
});

function recordingLog() {
  const lines = [];
  return { lines, log: (line) => lines.push(line) };
}

test('runNetworkPreflight: healthy runner exits 0 and never engages the redundant paths', async () => {
  const { lines, log } = recordingLog();
  let dohCalls = 0;
  let dohAddressCalls = 0;
  const exit = await runNetworkPreflight({
    log,
    systemLookup: async () => ['203.0.113.10'],
    dohLookup: async () => {
      dohCalls += 1;
      return ['203.0.113.10'];
    },
    httpsViaSystem: async () => true,
    httpsViaAddresses: async () => {
      dohAddressCalls += 1;
      return true;
    },
  });
  assert.equal(exit, 0);
  assert.equal(dohCalls, 0);
  assert.equal(dohAddressCalls, 0);
  assert.ok(lines.some((line) => line.includes('preflight passed')));
});

test('runNetworkPreflight: dead system resolver rescued by DoH exits 0 with a loud warning', async () => {
  const { lines, log } = recordingLog();
  const exit = await runNetworkPreflight({
    log,
    systemLookup: async () => {
      throw new Error('getaddrinfo EAI_AGAIN');
    },
    dohLookup: async () => ['203.0.113.10'],
    httpsViaSystem: async () => false,
    httpsViaAddresses: async () => true,
  });
  assert.equal(exit, 0);
  assert.ok(lines.some((line) => line.startsWith('::warning::runner-network:')));
  assert.ok(lines.some((line) => line.includes('system resolver failed')));
});

test('runNetworkPreflight: every path dead exits 1 and names the failure as infrastructure', async () => {
  const { lines, log } = recordingLog();
  const exit = await runNetworkPreflight({
    log,
    systemLookup: async () => {
      throw new Error('getaddrinfo EAI_AGAIN');
    },
    dohLookup: async () => [],
    httpsViaSystem: async () => false,
    httpsViaAddresses: async () => false,
  });
  assert.equal(exit, 1);
  assert.ok(lines.some((line) => line === `::error::${INFRASTRUCTURE_FAILURE_MESSAGE}`));
  assert.ok(lines.some((line) => line.includes('re-run to land on a fresh runner')));
});

for (const reachable of [true, false]) {
  test(`configured proxy with dead local DNS requires actual HTTPS reachability: ${reachable}`, async () => {
    const { lines, log } = recordingLog();
    const destinations = [];
    const exit = await runNetworkPreflight({
      env: { HTTPS_PROXY: 'http://127.0.0.1:1234' },
      log,
      systemLookup: async () => { throw new Error('EAI_AGAIN'); },
      dohLookup: async () => [],
      httpsViaSystem: async (url) => { destinations.push(url); return reachable; },
      httpsViaAddresses: async () => false,
    });
    assert.equal(exit, reachable ? 0 : 1);
    for (const host of ['github.com', 'api.github.com', 'registry.npmjs.org']) {
      assert.ok(destinations.includes(`https://${host}/`));
    }
    if (reachable) assert.ok(lines.some(line => line.includes('system resolver failed; reachable through configured HTTPS proxy')));
  });
}
