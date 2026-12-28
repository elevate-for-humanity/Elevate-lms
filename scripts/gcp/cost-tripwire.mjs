import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {evaluateWarmth, readLiveState, WARM_ALLOWLIST} from './warmth-policy.mjs';
import {readInventory} from './orphan-reaper.mjs';

// Daily GCP cost tripwire. Silence on normal days (exit 0, one summary
// line). On exception the run FAILS and every breach is named in an
// ::error line and in the step summary — the platform's watcher convention
// surfaces failed scheduled runs; a green run says nothing to anyone.
//
// Threshold logic (all constants live here, in the open):
//   T1 WARMTH   any minScale > 0 outside warmth-policy.mjs's allowlist.
//   T2 SURGE    a non-allowlist service's billable instance time in the
//               last day exceeds its trailing-6-day daily mean by > 25%
//               AND exceeds 3,600 s absolute (noise floor).
//   T3 REGISTRY Artifact Registry repository size above the cap. The cap
//               was the pre-cleanup baseline (9,500 GiB) until the owner's
//               D1 cleanup landed on 2026-12-26; it is now the size
//               measured at lift time (4,385.2 GiB — reclamation had not
//               yet reduced it) + 500 GiB headroom. Re-base it to the
//               settled post-cleanup size + 500 GiB once reclamation
//               completes.
//   T4 NEW      a service billing instance time yesterday that billed zero
//               across the prior 6 days and is not a known service.
//   T5 FLEET    a GCE instance RUNNING that is not in the known standing
//               set. (Old unattached disks are surfaced as notices by the
//               reaper, not as daily failures.)
export const REGISTRY_SIZE_CAP_GIB = 4885;
export const SURGE_RATIO = 1.25;
export const SURGE_FLOOR_SECONDS = 3600;
export const KNOWN_SERVICES = new Set([
  'elevate-admin-migration', 'elevate-admin-paris-qa', 'elevate-lms-migration',
  'elevate-marketing-migration', 'elevate-store-migration', 'elevate-studio-browser',
  'elevate-owned-cpu-llm', 'runner-waker',
]);
export const KNOWN_STANDING_INSTANCES = new Set([
  'elevate-pbx',               // phone system
  'legacy83-website',          // client site until her DNS flip
  // elevate-marketing-release-runner was removed 2026-12-26: owner
  // decision D4 executed — the standing VM is deleted, so the name
  // returning as a RUNNING instance is a T5 breach again.
  // elevate-studio-browser (the legacy VM) was removed 2026-12-26: owner
  // decision D2 executed — same reasoning. (The Cloud Run service of the
  // same name is a different resource and is not governed by this set.)
]);

export function evaluateTripwire({warmth, billable, registryGiB, instances}) {
  const exceptions = [];
  for (const v of warmth.violations) exceptions.push({rule: 'T1', text: `warmth violation: ${v.service}@${v.region}: ${v.findings.join('; ')}`});
  const allowNames = new Set(WARM_ALLOWLIST.map(a => a.service));
  for (const row of billable || []) {
    const days = row.dailySeconds || [];
    if (days.length < 2) continue;
    const yesterday = days[days.length - 1];
    const prior = days.slice(0, -1);
    const mean = prior.reduce((a, b) => a + b, 0) / prior.length;
    if (!KNOWN_SERVICES.has(row.service) && yesterday > 0 && prior.every(x => x === 0)) {
      exceptions.push({rule: 'T4', text: `newly billing service: ${row.service} billed ${Math.round(yesterday)} instance-seconds yesterday after 6 silent days`});
      continue;
    }
    if (!allowNames.has(row.service) && yesterday > SURGE_FLOOR_SECONDS && yesterday > mean * SURGE_RATIO) {
      exceptions.push({rule: 'T2', text: `instance-time surge: ${row.service} ${Math.round(yesterday)}s yesterday vs ${Math.round(mean)}s/day trailing mean`});
    }
  }
  if (registryGiB !== null && registryGiB !== undefined && registryGiB > REGISTRY_SIZE_CAP_GIB) {
    exceptions.push({rule: 'T3', text: `registry size ${registryGiB} GiB above cap ${REGISTRY_SIZE_CAP_GIB} GiB`});
  }
  for (const v of instances || []) {
    if (v.status === 'RUNNING' && !KNOWN_STANDING_INSTANCES.has(v.name) && !v.name.startsWith('jit-')) {
      exceptions.push({rule: 'T5', text: `standing instance outside the known set: ${v.name} (${v.zone}) RUNNING`});
    }
  }
  return exceptions;
}

async function readBillable(token, request = fetch) {
  const project = 'elegant-racer-299721';
  const end = new Date(), start = new Date(end.getTime() - 7 * 86400000);
  const url = new URL(`https://monitoring.googleapis.com/v3/projects/${project}/timeSeries`);
  url.searchParams.set('filter', 'metric.type="run.googleapis.com/container/billable_instance_time" AND resource.type="cloud_run_revision"');
  url.searchParams.set('interval.startTime', start.toISOString());
  url.searchParams.set('interval.endTime', end.toISOString());
  url.searchParams.set('aggregation.alignmentPeriod', '86400s');
  url.searchParams.set('aggregation.perSeriesAligner', 'ALIGN_SUM');
  url.searchParams.set('aggregation.crossSeriesReducer', 'REDUCE_SUM');
  url.searchParams.append('aggregation.groupByFields', 'metric.labels.service_name');
  const res = await request(url, {headers: {Authorization: 'Bearer ' + token}});
  if (!res.ok) throw Error('MONITORING_HTTP_' + res.status);
  const body = await res.json();
  return (body.timeSeries || []).map(ts => ({
    service: ts.metric?.labels?.service_name || '(unknown)',
    dailySeconds: (ts.points || []).map(p => Number(p.value?.doubleValue ?? p.value?.int64Value ?? 0)).reverse(),
  }));
}

async function readRegistryGiB(token, request = fetch) {
  const res = await request('https://artifactregistry.googleapis.com/v1/projects/elegant-racer-299721/locations/us-central1/repositories/elevate', {headers: {Authorization: 'Bearer ' + token}});
  if (!res.ok) throw Error('AR_HTTP_' + res.status);
  const body = await res.json();
  return body.sizeBytes ? Math.round(body.sizeBytes / 1073741824 * 10) / 10 : null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const token = execFileSync('gcloud', ['auth', 'print-access-token'], {encoding: 'utf8', timeout: 60000}).trim();
  const exceptions = [];
  let warmth = {violations: [], exceptions: [], ok: []};
  try { warmth = evaluateWarmth(readLiveState()); } catch (e) { exceptions.push({rule: 'SENSOR', text: 'warmth read failed: ' + e.message}); }
  let billable = [];
  try { billable = await readBillable(token); } catch (e) { exceptions.push({rule: 'SENSOR', text: 'monitoring read failed: ' + e.message}); }
  let registryGiB = null;
  try { registryGiB = await readRegistryGiB(token); } catch (e) { exceptions.push({rule: 'SENSOR', text: 'registry read failed: ' + e.message}); }
  let instances = [];
  try { instances = readInventory().instances; } catch (e) { exceptions.push({rule: 'SENSOR', text: 'compute read failed: ' + e.message}); }
  exceptions.push(...evaluateTripwire({warmth, billable, registryGiB, instances}));
  const out = {exceptions, warmthExceptions: warmth.exceptions, registryGiB, servicesWithBillableTime: billable.length};
  console.log(JSON.stringify(out, null, 1));
  for (const e of warmth.exceptions) console.log(`::notice title=Warmth exception (${e.kind})::${e.service}@${e.region}: ${e.reason}`);
  if (exceptions.length) {
    for (const e of exceptions) console.log(`::error title=GCP cost tripwire ${e.rule}::${e.text}`);
    console.log('TRIPWIRE: EXCEPTION — ' + exceptions.length + ' breach(es)');
    process.exit(1);
  }
  console.log('TRIPWIRE: normal — no exceptions');
}

