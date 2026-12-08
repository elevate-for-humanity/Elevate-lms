// Runner network preflight: prove — fast, before any dependency install —
// that this runner can resolve and reach GitHub and the npm registry.
//
// Why this exists: a runner with broken DNS used to be indistinguishable
// from a code failure. It burned its full job timeout inside
// `pnpm install`, and the Dec 7 E2E lanes lost shards to runner kills and
// stalls that looked like test failures. This check gives every required
// name and endpoint REDUNDANT, independently approved paths:
//
//   resolution: system resolver -> DNS-over-HTTPS via dns.google
//               -> DNS-over-HTTPS via cloudflare-dns.com
//   HTTPS:      system-DNS fetch -> HTTPS to DoH-resolved addresses
//
// A check passes when ANY of its paths succeeds, and every rescued path is
// named in a loud warning. The step fails only when EVERY path for a name
// or endpoint fails — that is a runner infrastructure failure, never a
// code failure, and the output says so plainly so the run can simply be
// re-dispatched onto a fresh runner. System-level DNS cannot be changed
// on GitHub-hosted runners (no admin), so redundancy lives at this
// resolution/tool layer, which is the layer that actually fails.
import { lookup } from 'node:dns/promises';
import { get as httpsGet } from 'node:https';
import { pathToFileURL } from 'node:url';

export const RESOLUTION_HOSTS = [
  'github.com',
  'api.github.com',
  'registry.npmjs.org',
];

export const HTTPS_ENDPOINTS = [
  { name: 'GitHub API', host: 'api.github.com', url: 'https://api.github.com/' },
  { name: 'npm registry', host: 'registry.npmjs.org', url: 'https://registry.npmjs.org/-/ping' },
];

export const DOH_PROVIDERS = [
  {
    id: 'dohGoogle',
    name: 'dns.google',
    buildUrl: (host) => `https://dns.google/resolve?name=${encodeURIComponent(host)}&type=A`,
  },
  {
    id: 'dohCloudflare',
    name: 'cloudflare-dns',
    buildUrl: (host) => `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=A`,
  },
];

export const INFRASTRUCTURE_FAILURE_MESSAGE =
  'runner network/DNS failure — infrastructure, re-run to land on a fresh runner';

const ATTEMPT_TIMEOUT_MS = 5000;

// Pure decision logic (unit-tested in verify-runner-network.test.mjs).
// report = {
//   resolution: { [host]: { system, dohGoogle, dohCloudflare } },
//   https:      { [host]: { system, doh } },
// }
// A name or endpoint is proven when at least one of its paths succeeded;
// a path that failed while another rescued it becomes a named warning.
export function evaluateNetworkReport(report) {
  const warnings = [];
  const failures = [];
  for (const host of RESOLUTION_HOSTS) {
    const paths = report?.resolution?.[host] ?? {};
    const rescuedBy = [];
    if (paths.dohGoogle) rescuedBy.push('dns.google DoH');
    if (paths.dohCloudflare) rescuedBy.push('cloudflare-dns DoH');
    if (paths.proxy) rescuedBy.push('configured HTTPS proxy');
    if (!paths.system && !rescuedBy.length) {
      failures.push(
        `${host}: did not resolve via the system resolver, dns.google DoH, or cloudflare-dns DoH`,
      );
    } else if (!paths.system) {
      warnings.push(
        `${host}: system resolver failed; ${paths.proxy ? 'reachable through' : 'resolved via'} ${rescuedBy.join(' and ')}`,
      );
    }
  }
  for (const endpoint of HTTPS_ENDPOINTS) {
    const paths = report?.https?.[endpoint.host] ?? {};
    if (!paths.system && !paths.doh) {
      failures.push(
        `${endpoint.name} (${endpoint.url}): unreachable via system DNS and via DoH-resolved addresses`,
      );
    } else if (!paths.system) {
      warnings.push(
        `${endpoint.name} (${endpoint.url}): HTTPS via system DNS failed; reachable via DoH-resolved addresses`,
      );
    }
  }
  return { ok: failures.length === 0, warnings, failures };
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function defaultSystemLookup(host) {
  const records = await withTimeout(
    lookup(host, { all: true, verbatim: true }),
    ATTEMPT_TIMEOUT_MS,
  );
  return records.map((record) => record.address);
}

async function defaultDohLookup(provider, host, fetchImpl = fetch) {
  const response = await fetchImpl(provider.buildUrl(host), {
    headers: { accept: 'application/dns-json', 'user-agent': 'elevate-runner-network-preflight' },
    signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
  });
  if (!response.ok) return [];
  const body = await response.json();
  return (body?.Answer ?? [])
    .filter((answer) => answer.type === 1 || answer.type === 28)
    .map((answer) => answer.data);
}

async function defaultHttpsViaSystem(url) {
  try {
    const response = await fetch(url, {
      headers: { 'user-agent': 'elevate-runner-network-preflight' },
      signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
    });
    // Any HTTP response — even a 4xx — proves the endpoint is reachable.
    await response.arrayBuffer().catch(() => {});
    return true;
  } catch {
    return false;
  }
}

// HTTPS pinned to already-resolved addresses (custom lookup), so the
// endpoint stays reachable even when the system resolver is the failure.
function defaultHttpsViaAddresses(url, addresses) {
  return new Promise((resolve) => {
    if (!addresses.length) {
      resolve(false);
      return;
    }
    const target = new URL(url);
    const v4 = addresses.filter((address) => !address.includes(':'));
    const pool = v4.length ? v4 : addresses;
    const family = v4.length ? 4 : 6;
    const request = httpsGet(
      {
        hostname: target.hostname,
        port: 443,
        path: `${target.pathname}${target.search}`,
        servername: target.hostname,
        timeout: ATTEMPT_TIMEOUT_MS,
        headers: { 'user-agent': 'elevate-runner-network-preflight' },
        lookup: (_hostname, options, callback) => {
          if (options.all) {
            callback(null, pool.map((address) => ({ address, family })));
          } else {
            callback(null, pool[0], family);
          }
        },
      },
      (response) => {
        response.resume();
        resolve(true);
      },
    );
    request.on('timeout', () => {
      request.destroy();
      resolve(false);
    });
    request.on('error', () => resolve(false));
  });
}

export async function runNetworkPreflight(deps = {}) {
  const systemLookup = deps.systemLookup ?? defaultSystemLookup;
  const dohLookup = deps.dohLookup ?? ((provider, host) => defaultDohLookup(provider, host, deps.fetchImpl));
  const httpsViaSystem = deps.httpsViaSystem ?? defaultHttpsViaSystem;
  const httpsViaAddresses = deps.httpsViaAddresses ?? defaultHttpsViaAddresses;
  const log = deps.log ?? ((line) => console.log(line));
  const env = deps.env ?? process.env;
  const proxyConfigured = Boolean(env.HTTPS_PROXY || env.https_proxy || env.ALL_PROXY || env.all_proxy);

  const report = { resolution: {}, https: {} };
  const addressesByHost = {};

  await Promise.all(
    RESOLUTION_HOSTS.map(async (host) => {
      const paths = { system: false, dohGoogle: false, dohCloudflare: false };
      let addresses = [];
      try {
        addresses = await systemLookup(host);
        paths.system = addresses.length > 0;
      } catch {
        paths.system = false;
      }
      if (!paths.system) {
        // Redundant approved resolvers engage only when the system path
        // fails, so a healthy runner pays no extra latency.
        const results = await Promise.all(
          DOH_PROVIDERS.map(async (provider) => {
            try {
              return { provider, found: await dohLookup(provider, host) };
            } catch {
              return { provider, found: [] };
            }
          }),
        );
        for (const { provider, found } of results) {
          paths[provider.id] = found.length > 0;
          if (found.length && !addresses.length) addresses = found;
        }
      }
      // Managed executors can delegate name resolution to their approved
      // outbound proxy. Prove each destination through that path; never claim
      // a successful local DNS lookup or infer reachability from configuration.
      if (!paths.system && !paths.dohGoogle && !paths.dohCloudflare && proxyConfigured) {
        paths.proxy = await httpsViaSystem(`https://${host}/`);
      }
      report.resolution[host] = paths;
      addressesByHost[host] = addresses;
      const state = (ok, engaged) => (ok ? 'ok' : engaged ? 'FAIL' : 'skipped');
      log(
        `[runner-network] resolve ${host}: system=${state(paths.system, true)} ` +
          `dns.google=${state(paths.dohGoogle, !paths.system)} ` +
          `cloudflare-dns=${state(paths.dohCloudflare, !paths.system)} ` +
          `proxy=${state(paths.proxy, proxyConfigured && !paths.system && !paths.dohGoogle && !paths.dohCloudflare)}`,
      );
    }),
  );

  await Promise.all(
    HTTPS_ENDPOINTS.map(async (endpoint) => {
      const system = await httpsViaSystem(endpoint.url);
      let doh = false;
      if (!system) doh = await httpsViaAddresses(endpoint.url, addressesByHost[endpoint.host] ?? []);
      report.https[endpoint.host] = { system, doh };
      log(
        `[runner-network] https ${endpoint.name} ${endpoint.url}: ` +
          `system=${system ? 'ok' : 'FAIL'} doh-addresses=${system ? 'skipped' : doh ? 'ok' : 'FAIL'}`,
      );
    }),
  );

  const verdict = evaluateNetworkReport(report);
  for (const warning of verdict.warnings) {
    log(`::warning::runner-network: ${warning}`);
  }
  if (!verdict.ok) {
    for (const failure of verdict.failures) {
      log(`[runner-network] FAIL: ${failure}`);
    }
    log(`::error::${INFRASTRUCTURE_FAILURE_MESSAGE}`);
    log(`[runner-network] ${INFRASTRUCTURE_FAILURE_MESSAGE}`);
    return 1;
  }
  log('[runner-network] runner network preflight passed: GitHub and the npm registry are reachable');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runNetworkPreflight();
}
