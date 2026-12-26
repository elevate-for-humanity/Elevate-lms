import {createHash, createHmac, timingSafeEqual} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {pathToFileURL} from 'node:url';
import {google, PROJECT, loadGoogleConfig} from './runtime-config.mjs';
import {inventoryStudioLiveState} from './inventory-studio-live-state.mjs';
import {isTerminalExecution} from './regional-capacity.mjs';

// Owner decision (approved 2026-12-26, "Do the safe repoint — release the
// tag only after the walkthrough passes"): the D5b execution released 11
// of the 12 excess warm tags on elevate-studio-browser and stopped on the
// 12th by name — course-qa-711c558f9db9 on elevate-studio-browser-00045-wer
// — because it is the ULTIMATE_LEARNER_RUNTHROUGH_URL of the seven-service
// course fleet. This is the approved sequence for that last tag, in order,
// acceptance-gated, rollback armed at every step:
//   1. Repoint ULTIMATE_LEARNER_RUNTHROUGH_URL on every fleet consumer
//      from the course-qa tag URL to the serving revision's tagged URL,
//      recording each prior value.
//   2. Drive the ACTUAL learner runthrough (the fleet's own flow: the
//      UltimatePlatformLearnerRuntime POST + ticket polling + signed
//      evidence verdict) against the repointed address.
//   3. ONLY on a passing verdict, release the course-qa tag. On any
//      failure — or a verdict that cannot be proven — roll every pointer
//      back to its recorded prior value and leave the tag warm.
// Nothing is ever left half-moved: every phase verifies by read-back, and
// every failure path restores and re-verifies before reporting.
const SERVICE = 'elevate-studio-browser';
const REGION = 'us-central1';
const REGIONS = ['us-central1', 'us-east1'];
const OLD_TAG = 'course-qa-711c558f9db9';
const OLD_REVISION = 'elevate-studio-browser-00045-wer';
const SERVING_TAG = 'sc-e3039f23-5a3aecc6';
const SERVING_REVISION = 'elevate-studio-browser-00103-bem';
const VAR = 'ULTIMATE_LEARNER_RUNTHROUGH_URL';
const SECRET_VAR = 'ULTIMATE_LEARNER_RUNTHROUGH_SECRET';
const WATCHED_VARS = ['STUDIO_BROWSER_URL', 'STUDIO_BROWSER_PUBLIC_URL', VAR];
const EXPECTED_CONSUMERS = [
  'elevate-course-builder',
  'elevate-course-builder-parallel',
  'elevate-course-instruction',
  'elevate-course-media',
  'elevate-course-photo-probe',
  'elevate-course-quality',
  'elevate-direct-course-release',
];
const CONTRACT_VERSION = 'ultimate-lesson-2026-10-29.1';
const CHECKS = [
  'desktop', 'mobile', 'pwa', 'film_playback', 'captions', 'knowledge_checks',
  'guided_practice', 'independent_practice', 'scenario', 'practical',
  'lesson_assessment', 'remediation', 'reassessment', 'progress_save',
  'resume', 'completion',
];

// Canonical contract hash — byte-identical algorithm to
// lib/ultimate-course-builder/core/lesson-contract.ts contractHash and to
// services/studio-browser/learner-runthrough.mjs canonicalHash.
export function canonicalHash(value) {
  const canonical = v => Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])]))
      : v;
  return createHash('sha256').update(JSON.stringify(canonical(value)) ?? 'null').digest('hex');
}

// Byte-identical rule to lib/ultimate-course-builder/media/playback-source.mjs.
export function renderPlaybackUrl(render) {
  for (const value of [render?.playbackUrl, render?.videoUrl]) {
    if (typeof value !== 'string' || !value.trim()) continue;
    if (/^\/api\/courses\/[^/?#]+\/lessons\/[^/?#]+\/playback$/.test(value)) return value;
    try { if (new URL(value).protocol === 'https:') return value; } catch { /* not absolute */ }
  }
  return null;
}

export function authoredManufacturingSimulation(artifacts) {
  const authored = artifacts?.assessment_alignment?.authoredPreservation?.experience?.manufacturingSimulation;
  return authored === undefined ? artifacts?.learning_objectives?.blueprint?.manufacturingSimulation : authored;
}

// Choose the runthrough input exactly as the fleet's learner_runthrough
// handler does: a staged lesson build whose finished media QA carries the
// inspected media hash, with the render's playback URL as videoUrl. A
// lesson with no authored manufacturing simulation is preferred (the
// fleet's extra client-side manufacturing assertion then does not apply);
// if every candidate carries one, the first is used and its evidence must
// additionally carry the passing manufacturing workflow summary.
export function pickLesson(rows) {
  const candidates = [];
  for (const row of rows || []) {
    const artifacts = row?.artifacts;
    const mediaSha256 = artifacts?.finished_media_qa?.mediaQA?.inspection?.mediaSha256;
    const videoUrl = renderPlaybackUrl(artifacts?.lesson_film_render?.render);
    const courseId = row?.ultimate_course_builds?.course_id;
    if (typeof mediaSha256 !== 'string' || !mediaSha256 || typeof videoUrl !== 'string' || !videoUrl || !courseId) continue;
    candidates.push({
      lessonBuildId: row.id,
      courseId,
      lessonId: row.competency_id,
      videoUrl,
      mediaSha256,
      artifactHash: canonicalHash(artifacts),
      manufacturing: authoredManufacturingSimulation(artifacts) !== undefined,
      artifacts,
    });
  }
  if (!candidates.length) return null;
  return candidates.find(c => !c.manufacturing) || candidates[0];
}

// Pure topology + consumer plan. Refuses (by name) on any state other than
// the exact one the owner approved moving from.
export function planRepoint({traffic, targets}) {
  const serving = (traffic || []).filter(t => Number(t.percent || 0) > 0);
  if (serving.length !== 1 || serving[0].revisionName !== SERVING_REVISION || Number(serving[0].percent) !== 100)
    return {action: 'refuse', reason: 'SERVING_TOPOLOGY_UNVERIFIED'};
  const oldEntry = (traffic || []).find(t => t.tag === OLD_TAG);
  if (!oldEntry || oldEntry.revisionName !== OLD_REVISION || !oldEntry.url)
    return {action: 'refuse', reason: 'COURSE_QA_TAG_STATE_UNVERIFIED'};
  const servingEntry = (traffic || []).find(t => t.tag === SERVING_TAG);
  if (!servingEntry || servingEntry.revisionName !== SERVING_REVISION || !servingEntry.url)
    return {action: 'refuse', reason: 'SERVING_TAG_STATE_UNVERIFIED'};
  const oldEndpoint = new URL('/learner/runthrough', oldEntry.url).href;
  const newEndpoint = new URL('/learner/runthrough', servingEntry.url).href;
  const names = [...new Set((targets || []).map(t => t.name))].sort();
  const expected = [...EXPECTED_CONSUMERS].sort();
  if (!isDeepStrictEqual(names, expected))
    return {action: 'refuse', reason: 'CONSUMER_SET_MISMATCH', found: names, expected};
  // A consumer may already sit on the new endpoint (an earlier gated run
  // or the fleet's own redeploy converged it). That is the desired end
  // state, not a mismatch: it joins the move as an idempotent no-op and
  // joins the rollback scope with the old endpoint as its prior value.
  for (const t of targets) {
    if (t.form !== 'inline') return {action: 'refuse', reason: 'CONSUMER_VALUE_NOT_INLINE', consumer: t.name, form: t.form};
    if (t.value !== oldEndpoint && t.value !== newEndpoint) return {action: 'refuse', reason: 'CONSUMER_VALUE_MISMATCH', consumer: t.name};
    if (t.containerIndex !== 0 || t.occurrences !== 1) return {action: 'refuse', reason: 'CONSUMER_LAYOUT_UNVERIFIED', consumer: t.name};
  }
  return {action: 'repoint', oldEndpoint, newEndpoint, targets: names,
    alreadyMoved: [...new Set((targets || []).filter(t => t.value === newEndpoint).map(t => t.name + '@' + t.region))]};
}

// The fleet's own verdict (UltimatePlatformLearnerRuntime.verify +
// evaluateLearnerRunthrough): the signed evidence must match the request,
// be fresh, and every required check must carry a passed observation.
export function evaluateRunthroughEvidence({evidence, signature, secret, request, now = Date.now()}) {
  const problems = [];
  if (!evidence || typeof evidence !== 'object') return {pass: false, problems: ['EVIDENCE_MISSING'], results: {}};
  const expected = createHmac('sha256', secret).update(canonicalHash(evidence)).digest('hex');
  if (typeof signature !== 'string' || signature.length !== expected.length ||
      !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) problems.push('SIGNATURE_INVALID');
  if (evidence.contractVersion !== request.contractVersion) problems.push('CONTRACT_VERSION_MISMATCH');
  if (evidence.mediaSha256 !== request.mediaSha256) problems.push('MEDIA_HASH_MISMATCH');
  if (evidence.artifactHash !== request.artifactHash) problems.push('ARTIFACT_HASH_MISMATCH');
  if (evidence.lessonBuildId !== request.lessonBuildId) problems.push('LESSON_BUILD_MISMATCH');
  if (!evidence.testRunId) problems.push('TEST_RUN_ID_MISSING');
  if (!Array.isArray(evidence.observations)) problems.push('OBSERVATIONS_MISSING');
  const checkedAt = Date.parse(evidence.checkedAt);
  if (!Number.isFinite(checkedAt) || Math.abs(now - checkedAt) > 600000) problems.push('EVIDENCE_STALE');
  const results = {};
  for (const check of CHECKS) {
    results[check] = Array.isArray(evidence.observations) && evidence.observations.some(o =>
      o.check === check && o.passed === true &&
      typeof o.action === 'string' && o.action.trim() &&
      typeof o.observed === 'string' && o.observed.trim());
  }
  const failed = CHECKS.filter(c => results[c] !== true);
  if (request.manufacturing) {
    const w = evidence.manufacturingWorkflow;
    if (!w || w.version !== 'staged-manufacturing-qa-v1' || w.score !== 100 ||
        w.criticalMisses !== 0 || w.persisted !== true || w.completionObserved !== true ||
        w.submittedThroughUI !== true)
      problems.push('MANUFACTURING_EVIDENCE_REQUIRED');
  }
  return {pass: problems.length === 0 && failed.length === 0, problems, failed, results};
}


export function diffSummary(expected, actual, path = '', out = []) {
  if (out.length >= 24) return out;
  if (isDeepStrictEqual(expected, actual)) return out;
  const render = v => typeof v === 'string'
    ? (/^https:\/\/[a-z0-9.-]+(\/[a-z0-9/_.-]*)?$/i.test(v) ? v : '<string len=' + v.length + '>')
    : (v === null || typeof v === 'number' || typeof v === 'boolean' ? String(v) : '<' + (Array.isArray(v) ? 'array' : typeof v) + '>');
  if (expected === null || actual === null || typeof expected !== 'object' || typeof actual !== 'object') {
    out.push(path + ': ' + render(expected) + ' -> ' + render(actual));
    return out;
  }
  if (Array.isArray(expected) !== Array.isArray(actual)) { out.push(path + ': type differs'); return out; }
  if (Array.isArray(expected)) {
    if (expected.length !== actual.length) out.push(path + ': length ' + expected.length + ' -> ' + actual.length);
    for (let i = 0; i < Math.min(expected.length, actual.length); i += 1) diffSummary(expected[i], actual[i], path + '[' + i + ']', out);
    return out;
  }
  for (const key of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
    if (!(key in expected)) { out.push(path + '.' + key + ': extra-in-actual'); continue; }
    if (!(key in actual)) { out.push(path + '.' + key + ': missing-in-actual'); continue; }
    diffSummary(expected[key], actual[key], path + '.' + key, out);
  }
  return out;
}

const envRowsOf = spec => {
  const out = [];
  (spec?.containers || []).forEach((container, containerIndex) => {
    for (const row of container.env || []) out.push({containerIndex, row});
  });
  return out;
};

function resolveValue(run, row) {
  if (typeof row.value === 'string') return {form: 'inline', value: row.value};
  const ref = row.valueFrom?.secretKeyRef;
  if (/^[A-Za-z0-9_-]+$/.test(ref?.name || '') && /^(latest|[1-9][0-9]*)$/.test(ref?.key || ''))
    return {form: 'secret', value: run(['secrets', 'versions', 'access', ref.key, '--secret=' + ref.name, '--project=' + PROJECT]), secretRef: {name: ref.name, key: ref.key}};
  return {form: 'unresolved', value: null};
}

// Full consumer scan across both regions: service templates, serving
// revision specs, job templates, and non-terminal job executions, for all
// three watched browser variables. Mirrors browserConsumerBindings'
// coverage, but keeps the source of every reference so the release gate
// can tell a live binding from an immutable historical snapshot.
function scanBrowserReferences(run) {
  const records = [];
  const read = args => JSON.parse(run([...args, '--project=' + PROJECT, '--format=json']));
  for (const region of REGIONS) {
    const scope = ['--region=' + region];
    const services = read(['run', 'services', 'list', ...scope]);
    const jobs = read(['run', 'jobs', 'list', ...scope]);
    if (!Array.isArray(services) || !Array.isArray(jobs)) throw Error('REPOINT_INVENTORY_UNAVAILABLE');
    const collect = (spec, base) => {
      for (const {containerIndex, row} of envRowsOf(spec)) {
        if (!WATCHED_VARS.includes(row.name)) continue;
        const resolved = resolveValue(run, row);
        records.push({...base, variable: row.name, containerIndex, occurrences: envRowsOf(spec).filter(e => e.row.name === row.name).length, ...resolved});
      }
    };
    for (const item of services) {
      collect(item.spec?.template?.spec, {kind: 'service', source: 'template', name: item.metadata?.name, region});
      for (const traffic of item.status?.traffic || []) if (traffic.percent > 0) {
        const revision = read(['run', 'revisions', 'describe', traffic.revisionName, ...scope]);
        collect(revision.spec, {kind: 'service', source: 'serving-revision', name: item.metadata?.name, region, revision: traffic.revisionName});
      }
    }
    for (const item of jobs) {
      collect(item.spec?.template?.spec?.template?.spec, {kind: 'job', source: 'template', name: item.metadata?.name, region});
      const executions = read(['run', 'jobs', 'executions', 'list', '--job=' + item.metadata.name, ...scope]);
      if (!Array.isArray(executions)) throw Error('REPOINT_INVENTORY_UNAVAILABLE');
      for (const execution of executions) if (!isTerminalExecution(execution))
        collect(execution.spec?.template?.spec, {kind: 'job', source: 'execution', name: item.metadata?.name, region, execution: execution.metadata?.name});
    }
  }
  return records;
}

const containersOf = (kind, resource) => kind === 'job'
  ? resource.spec?.template?.spec?.template?.spec?.containers
  : resource.spec?.template?.spec?.containers;

function envEntryOf(kind, resource, name) {
  const found = [];
  (containersOf(kind, resource) || []).forEach((container, containerIndex) => {
    for (const row of container.env || []) if (row.name === name) found.push({containerIndex, row});
  });
  return found;
}

function withEnvValue(kind, resource, name, value) {
  const clone = structuredClone(resource);
  const found = envEntryOf(kind, clone, name);
  if (found.length !== 1) throw Error('REPOINT_LAYOUT_UNVERIFIED');
  found[0].row.value = value;
  delete found[0].row.valueFrom;
  return clone;
}

export async function repointCourseQaRunthrough({run = google, inventory = inventoryStudioLiveState, request = fetch, now = Date.now} = {}) {
  const report = {service: SERVICE, oldTag: OLD_TAG, oldRevision: OLD_REVISION, servingRevision: SERVING_REVISION};
  const read = args => JSON.parse(run([...args, '--project=' + PROJECT, '--format=json']));
  const readService = () => read(['run', 'services', 'describe', SERVICE, '--region=' + REGION]);
  const readRevisions = () => Object.fromEntries(read(['run', 'revisions', 'list', '--service=' + SERVICE, '--region=' + REGION])
    .map(r => [r.metadata.name, String(r.metadata?.annotations?.['autoscaling.knative.dev/minScale'] ?? r.spec?.template?.metadata?.annotations?.['autoscaling.knative.dev/minScale'] ?? '0')]));
  const readResource = consumer => consumer.kind === 'job'
    ? read(['run', 'jobs', 'describe', consumer.name, '--region=' + consumer.region])
    : read(['run', 'services', 'describe', consumer.name, '--region=' + consumer.region]);
  const healthy = state => state?.providerAuthStorage?.ready === true && state?.providerAuthStorage?.persistent === true;

  // ---- Phase 0: inventory and plan (no changes) ----
  console.error(JSON.stringify({phase: 'inventory'}));
  const before = readService();
  const records = scanBrowserReferences(run);
  const targets = records.filter(r => r.source === 'template' && r.variable === VAR && typeof r.value === 'string' &&
    (r.value.includes(OLD_TAG + '---') || r.value.includes(SERVING_TAG + '---')));
  const otherHolders = records.filter(r => r.source === 'template' && r.variable === VAR && !targets.includes(r));
  console.error(JSON.stringify({phase: 'inventory-detail',
    targets: targets.map(t => ({name: t.name, kind: t.kind, region: t.region, value: t.value})),
    otherHolders: otherHolders.map(t => ({name: t.name, kind: t.kind, region: t.region, form: t.form, value: t.value}))}));
  // Other holders of the variable that do NOT point at the course-qa tag
  // are out of scope for this move and cannot be affected by the untag
  // (observed live 2026-12-26: elevate-course-builder-overflow and
  // elevate-course-builder-repair point at the public browser domain,
  // which serves the serving revision). They are recorded in the report,
  // never silently ignored — and the phase-3 release gate still refuses
  // if any reference to the OLD TAG survives anywhere.
  report.otherHolders = otherHolders.map(t => ({name: t.name, kind: t.kind, region: t.region, value: t.value}));
  const plan = planRepoint({traffic: before.status?.traffic || [], targets});
  if (plan.action !== 'repoint') throw Error('REPOINT_PLAN_REFUSED:' + plan.reason + (plan.consumer ? ':' + plan.consumer : ''));
  report.oldEndpoint = plan.oldEndpoint;
  report.newEndpoint = plan.newEndpoint;
  report.consumers = targets.map(t => ({name: t.name, kind: t.kind, region: t.region, priorValue: t.value}));
  console.error(JSON.stringify({phase: 'plan', action: plan.action, consumers: report.consumers.map(c => c.name)}));
  if (!healthy(await inventory({run}))) throw Error('REPOINT_FUNCTIONAL_ACCEPTANCE_REQUIRED');

  // ---- Phase 1: repoint every consumer, read back each ----
  const changed = [];
  const rollbackChanged = async () => {
    let ok = true;
    for (const entry of [...changed].reverse()) {
      try {
        run(['run', entry.consumer.kind === 'job' ? 'jobs' : 'services', 'update', entry.consumer.name,
          '--region=' + entry.consumer.region, '--project=' + PROJECT,
          '--update-env-vars=' + VAR + '=' + plan.oldEndpoint, '--quiet']);
        const expected = withEnvValue(entry.consumer.kind, entry.priorResource, VAR, plan.oldEndpoint);
        const expectedSlice = entry.consumer.kind === 'job' ? expected.spec : expected.spec?.template;
        let matched = false;
        for (let attempt = 0; attempt < 7 && !matched; attempt += 1) {
          const restored = readResource(entry.consumer);
          const restoredSlice = entry.consumer.kind === 'job' ? restored.spec : restored.spec?.template;
          matched = isDeepStrictEqual(restoredSlice, expectedSlice);
          if (!matched && attempt < 6) await new Promise(resolve => setTimeout(resolve, 5000));
        }
        if (!matched) ok = false;
      } catch { ok = false; }
    }
    return ok;
  };
  const specSlice = (kind, resource) => kind === 'job' ? resource.spec : resource.spec?.template;
  const readBackMatches = async (consumer, expectedResource) => {
    const expectedSlice = specSlice(consumer.kind, expectedResource);
    let lastActual = null;
    for (let attempt = 0; attempt < 7; attempt += 1) {
      const after = readResource(consumer);
      lastActual = specSlice(consumer.kind, after);
      if (isDeepStrictEqual(lastActual, expectedSlice)) return true;
      if (attempt < 6) await new Promise(resolve => setTimeout(resolve, 5000));
    }
    console.error(JSON.stringify({phase: 'readback-diff', consumer: consumer.name, region: consumer.region, diff: diffSummary(expectedSlice, lastActual)}));
    return false;
  };
  try {
    for (const consumer of targets) {
      const priorResource = readResource(consumer);
      const priorEntry = envEntryOf(consumer.kind, priorResource, VAR);
      if (priorEntry.length !== 1 || priorEntry[0].row.value !== consumer.value) throw Error('REPOINT_CONSUMER_CHANGED:' + consumer.name);
      run(['run', consumer.kind === 'job' ? 'jobs' : 'services', 'update', consumer.name,
        '--region=' + consumer.region, '--project=' + PROJECT,
        '--update-env-vars=' + VAR + '=' + plan.newEndpoint, '--quiet']);
      // The update has landed: this consumer is in the rollback scope from
      // this moment, whatever the read-back below concludes.
      changed.push({consumer, priorValue: plan.oldEndpoint, priorResource});
      const expected = withEnvValue(consumer.kind, priorResource, VAR, plan.newEndpoint);
      if (!await readBackMatches(consumer, expected)) throw Error('REPOINT_READBACK_FAILED:' + consumer.name);
      console.error(JSON.stringify({phase: 'consumer-repointed', consumer: consumer.name, region: consumer.region}));
    }
  } catch (error) {
    console.error(JSON.stringify({phase: 'repoint-failed', error: String(error.message || '').slice(0, 300), code: typeof error.code === 'string' ? error.code : null, stderrTail: typeof error.stderrTail === 'string' ? error.stderrTail : null}));
    const restored = await rollbackChanged();
    throw Error(restored ? 'REPOINT_CHANGE_ROLLED_BACK' : 'REPOINT_ROLLBACK_UNVERIFIED');
  }
  for (const consumer of targets) {
    if (!changed.some(c => c.consumer === consumer)) {
      const priorResource = readResource(consumer);
      changed.push({consumer, priorValue: plan.oldEndpoint, priorResource});
    }
  }
  report.repointed = changed.map(c => c.consumer.name + '@' + c.consumer.region);
  console.error(JSON.stringify({phase: 'repointed', consumers: report.repointed}));

  // ---- Phase 2: the actual learner runthrough, fleet-style ----
  let verdict;
  try {
    verdict = await driveRunthrough({run, request, endpoint: plan.newEndpoint, now});
  } catch (error) {
    const restored = await rollbackChanged();
    report.runthroughError = /^REPOINT_RUNTHROUGH_[A-Z_]+/.test(error.message || '') ? error.message : 'REPOINT_RUNTHROUGH_UNAVAILABLE';
    report.rolledBack = restored;
    return {...report, outcome: restored ? 'ROLLED_BACK_RUNTHROUGH_FAILED' : 'ROLLBACK_UNVERIFIED', released: false};
  }
  report.runthrough = verdict.summary;
  console.error(JSON.stringify({phase: 'runthrough', pass: verdict.pass}));
  if (!verdict.pass) {
    const restored = await rollbackChanged();
    report.rolledBack = restored;
    return {...report, outcome: restored ? 'ROLLED_BACK_RUNTHROUGH_FAILED' : 'ROLLBACK_UNVERIFIED', released: false};
  }

  // ---- Phase 3: release gate — no live reference to the old tag may remain ----
  const afterRecords = scanBrowserReferences(run);
  const remaining = afterRecords.filter(r => typeof r.value === 'string' && r.value.includes(OLD_TAG + '---'));
  const liveRemaining = remaining.filter(r => r.source === 'template' || r.source === 'serving-revision');
  if (liveRemaining.length) {
    // A template or serving revision still points at the old tag: the move
    // is not complete. Roll the pointers back; the tag stays warm.
    const restored = await rollbackChanged();
    report.remainingReferences = liveRemaining.map(r => ({name: r.name, source: r.source, variable: r.variable}));
    report.rolledBack = restored;
    return {...report, outcome: restored ? 'ROLLED_BACK_REFERENCES_REMAIN' : 'ROLLBACK_UNVERIFIED', released: false};
  }
  const executionRemaining = remaining.filter(r => r.source === 'execution');
  if (executionRemaining.length) {
    // The runthrough passed on the serving revision and every template is
    // repointed, but a still-running job execution carries the old address
    // in its immutable snapshot. Do not untag under it; the pointers stay
    // on the proven endpoint (the desired end state) and the tag stays
    // warm until those executions finish.
    report.remainingReferences = executionRemaining.map(r => ({name: r.name, source: r.source, execution: r.execution, variable: r.variable}));
    return {...report, outcome: 'REPOINTED_RUNTHROUGH_PASSED_RELEASE_BLOCKED_BY_LIVE_EXECUTION', released: false};
  }

  console.error(JSON.stringify({phase: 'release-gate-clear'}));
  // ---- Phase 4: release the tag, read back, functional acceptance ----
  const servingBefore = (before.status?.traffic || []).filter(t => Number(t.percent || 0) > 0)
    .map(t => [t.revisionName, Number(t.percent || 0)]).sort((a, b) => a[0].localeCompare(b[0]));
  try {
    run(['run', 'services', 'update-traffic', SERVICE, '--region=' + REGION, '--project=' + PROJECT, '--remove-tags=' + OLD_TAG, '--quiet']);
    const after = readService();
    const afterTraffic = after.status?.traffic || [];
    if (afterTraffic.some(t => t.tag === OLD_TAG)) throw Error('REPOINT_UNTAG_READBACK_FAILED');
    const servingAfter = afterTraffic.filter(t => Number(t.percent || 0) > 0)
      .map(t => [t.revisionName, Number(t.percent || 0)]).sort((a, b) => a[0].localeCompare(b[0]));
    if (!isDeepStrictEqual(servingBefore, servingAfter)) throw Error('REPOINT_UNTAG_READBACK_FAILED');
    if (!isDeepStrictEqual(before.spec?.template, after.spec?.template)) throw Error('REPOINT_UNTAG_READBACK_FAILED');
    if (before.status?.latestCreatedRevisionName !== after.status?.latestCreatedRevisionName) throw Error('REPOINT_UNTAG_READBACK_FAILED');
    if (!healthy(await inventory({run}))) throw Error('REPOINT_UNTAG_POST_ACCEPTANCE_FAILED');
    const revisions = readRevisions();
    const warmRouted = afterTraffic
      .filter(t => Number(t.percent || 0) > 0 || t.tag)
      .map(t => t.revisionName)
      .filter((name, i, all) => all.indexOf(name) === i)
      .filter(name => revisions[name] !== '0');
    report.warmRoutedRevisionsAfter = warmRouted;
    if (!(warmRouted.length === 1 && warmRouted[0] === SERVING_REVISION)) throw Error('REPOINT_WARMTH_READBACK_FAILED');
    return {...report, outcome: 'RELEASED', released: true, servingWarmthPreserved: true, functionalAcceptance: true};
  } catch (error) {
    try {
      const nowState = readService();
      if (!(nowState.status?.traffic || []).some(t => t.tag === OLD_TAG)) {
        run(['run', 'services', 'update-traffic', SERVICE, '--region=' + REGION, '--project=' + PROJECT,
          '--update-tags=' + OLD_TAG + '=' + OLD_REVISION, '--quiet']);
      }
      const restored = readService();
      if (!(restored.status?.traffic || []).some(t => t.tag === OLD_TAG && t.revisionName === OLD_REVISION))
        throw Error('REPOINT_UNTAG_ROLLBACK_READBACK_FAILED');
    } catch { throw Error('REPOINT_UNTAG_ROLLBACK_FAILED'); }
    throw Error('REPOINT_UNTAG_CHANGE_ROLLED_BACK');
  }
}

// Drive the fleet's own runthrough flow against the given endpoint:
// resolve the shared secret and the Supabase store the fleet reads its
// staged lesson from, POST the exact request the adapter builds, poll the
// ticket, and return the fleet-semantics verdict over the signed evidence.

// Saved builds outlive their private B2 query signatures; the fleet renews
// access to the same object before use (resolveStoredNarrationUrl in
// lib/ultimate-course-builder/quality/narration-audio-analysis.ts, signing
// via lib/storage/elevate-media-storage.ts). This mirrors that contract:
// trusted media host only, same bucket/key, SigV4 query signing with the
// platform's own media credentials from the worker/job environment (names
// scanned in the storage module's own fallback order; values never print),
// and a reachability probe before the URL is used. A stable relative
// playback route needs no renewal.
export function presignS3GetUrl({accessKeyId, secretAccessKey, region, host, key, expiresSeconds, now}) {
  const enc = v => encodeURIComponent(v).replace(/[!*'()]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const dateStamp = amzDate.slice(0, 8);
  const scope = dateStamp + '/' + region + '/s3/aws4_request';
  const params = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': accessKeyId + '/' + scope,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expiresSeconds),
    'X-Amz-SignedHeaders': 'host',
  };
  const query = Object.keys(params).sort().map(k => enc(k) + '=' + enc(params[k])).join('&');
  const canonicalUri = '/' + key.split('/').map(enc).join('/');
  const canonicalRequest = ['GET', canonicalUri, query, 'host:' + host + '\n', 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, createHash('sha256').update(canonicalRequest).digest('hex')].join('\n');
  const hmac = (keyMaterial, data) => createHmac('sha256', keyMaterial).update(data).digest();
  const signingKey = hmac(hmac(hmac(hmac('AWS4' + secretAccessKey, dateStamp), region), 's3'), 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');
  return 'https://' + host + canonicalUri + '?' + query + '&X-Amz-Signature=' + signature;
}

async function renewMediaUrl({envSources, videoUrl, request}) {
  if (videoUrl.startsWith('/')) return videoUrl;
  const probe = async url => {
    try {
      const r = await request(url, {headers: {Range: 'bytes=0-1023'}, signal: AbortSignal.timeout(30000)});
      await r.body?.cancel();
      return r.status;
    } catch { return 0; }
  };
  const directStatus = await probe(videoUrl);
  console.error(JSON.stringify({phase: 'runthrough-media-probe', status: directStatus, renewed: false}));
  if (directStatus === 200 || directStatus === 206) return videoUrl;
  const url = new URL(videoUrl);
  const flat = new Map();
  for (const source of envSources) for (const {name, value} of source)
    if (typeof value === 'string' && !flat.has(name)) flat.set(name, value);
  const pick = names => { for (const n of names) if (flat.get(n)) return flat.get(n); return null; };
  const accessKeyId = pick(['ELEVATE_MEDIA_ACCESS_KEY_ID', 'S3_ACCESS_KEY_ID', 'R2_ACCESS_KEY', 'CLOUDFLARE_R2_ACCESS_KEY_ID', 'AWS_ACCESS_KEY_ID']);
  const secretAccessKey = pick(['ELEVATE_MEDIA_SECRET_ACCESS_KEY', 'S3_SECRET_ACCESS_KEY', 'R2_SECRET_KEY', 'CLOUDFLARE_R2_SECRET_ACCESS_KEY', 'AWS_SECRET_ACCESS_KEY']);
  const configuredBucket = pick(['ELEVATE_MEDIA_BUCKET', 'S3_BUCKET', 'R2_BUCKET', 'CLOUDFLARE_R2_BUCKET_NAME', 'CLOUDFLARE_R2_BUCKET', 'AWS_S3_BUCKET']);
  const hostMatch = /^([a-z0-9][a-z0-9-]{1,61})\.s3\.([a-z0-9-]+)\.backblazeb2\.com$/i.exec(url.hostname);
  if (!accessKeyId || !secretAccessKey || !hostMatch) throw Error('REPOINT_RUNTHROUGH_INPUT_UNAVAILABLE');
  const bucket = hostMatch[1];
  if (configuredBucket && configuredBucket !== bucket) throw Error('REPOINT_RUNTHROUGH_INPUT_UNAVAILABLE');
  const region = pick(['ELEVATE_MEDIA_REGION', 'S3_REGION', 'R2_REGION', 'AWS_REGION']) || hostMatch[2];
  const key = decodeURIComponent(url.pathname.replace(/^\//, ''));
  const renewed = presignS3GetUrl({accessKeyId, secretAccessKey, region, host: url.hostname, key, expiresSeconds: 3600, now: new Date()});
  const renewedStatus = await probe(renewed);
  console.error(JSON.stringify({phase: 'runthrough-media-probe', status: renewedStatus, renewed: true}));
  if (renewedStatus !== 200 && renewedStatus !== 206) throw Error('REPOINT_RUNTHROUGH_INPUT_UNAVAILABLE');
  return renewed;
}

async function driveRunthrough({run, request, endpoint, now}) {
  const read = args => JSON.parse(run([...args, '--project=' + PROJECT, '--format=json']));
  const builderJob = read(['run', 'jobs', 'describe', 'elevate-course-builder', '--region=' + REGION]);
  const secretEntry = envRowsOf(builderJob.spec?.template?.spec?.template?.spec)
    .filter(e => e.row.name === SECRET_VAR);
  if (secretEntry.length !== 1) throw Error('REPOINT_RUNTHROUGH_SECRET_UNVERIFIED');
  const secret = resolveValue(run, secretEntry[0].row).value;
  if (typeof secret !== 'string' || secret.length < 16) throw Error('REPOINT_RUNTHROUGH_SECRET_UNVERIFIED');

  // Supabase credentials: the ultimate-worker runtime config first, then
  // the course-builder job's own environment (names only are inspected;
  // values are never printed).
  const envSources = [];
  try {
    const config = loadGoogleConfig('ultimate-worker', run);
    envSources.push(Object.entries(config.runtimeEnvironment || {}).map(([name, value]) => ({name, value})));
  } catch { /* fall through to the job environment */ }
  envSources.push(envRowsOf(builderJob.spec?.template?.spec?.template?.spec)
    .map(e => ({name: e.row.name, value: resolveValue(run, e.row).value})));
  let supabaseUrl = null, supabaseKey = null;
  for (const source of envSources) {
    for (const {name, value} of source) {
      if (typeof value !== 'string') continue;
      if (!supabaseUrl && (name === 'SUPABASE_URL' || name === 'NEXT_PUBLIC_SUPABASE_URL')) supabaseUrl = value;
      if (!supabaseKey && ['SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SERVICE_KEY', 'SUPABASE_SECRET_KEY', 'SUPABASE_ADMIN_KEY'].includes(name)) supabaseKey = value;
    }
    if (supabaseUrl && supabaseKey) break;
  }
  if (!supabaseUrl || !supabaseKey) throw Error('REPOINT_RUNTHROUGH_STORE_UNVERIFIED');

  // Filter server-side to builds whose finished media QA inspected a media
  // hash: without it the 25-row window fills with in-progress builds and
  // the newest finished build (the fleet's real input) falls outside it.
  const query = new URLSearchParams({
    select: 'id,competency_id,artifacts,ultimate_course_builds!inner(course_id)',
    order: 'updated_at.desc',
    limit: '25',
    'artifacts->finished_media_qa->mediaQA->inspection->>mediaSha256': 'not.is.null',
  });
  const listResponse = await request(supabaseUrl.replace(/\/$/, '') + '/rest/v1/ultimate_lesson_builds?' + query, {
    headers: {apikey: supabaseKey, Authorization: 'Bearer ' + supabaseKey},
    signal: AbortSignal.timeout(30000),
  });
  if (!listResponse.ok) throw Error('REPOINT_RUNTHROUGH_STORE_UNVERIFIED');
  const rows = await listResponse.json();
  const lesson = pickLesson(rows);
  if (!lesson) throw Error('REPOINT_RUNTHROUGH_INPUT_UNAVAILABLE');
  lesson.videoUrl = await renewMediaUrl({envSources, videoUrl: lesson.videoUrl, request});
  const payload = {
    lessonBuildId: lesson.lessonBuildId,
    courseId: lesson.courseId,
    lessonId: lesson.lessonId,
    videoUrl: lesson.videoUrl,
    contractVersion: CONTRACT_VERSION,
    mediaSha256: lesson.mediaSha256,
    artifactHash: lesson.artifactHash,
    requiredChecks: CHECKS,
  };

  let response = await request(endpoint, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + secret},
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(120000),
  });
  for (let retry = 0; response.status === 429 && retry < 20; retry += 1) {
    await response.body?.cancel();
    await new Promise(resolve => setTimeout(resolve, 15000));
    response = await request(endpoint, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + secret},
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(120000),
    });
  }
  if (response.status === 202) {
    const {testTicket} = await response.json();
    if (typeof testTicket !== 'string' || !/^[a-f0-9-]{36}$/i.test(testTicket)) throw Error('REPOINT_RUNTHROUGH_TICKET_INVALID');
    const deadline = Date.now() + 3600000;
    do {
      await new Promise(resolve => setTimeout(resolve, 5000));
      response = await request(endpoint.replace(/\/$/, '') + '/' + testTicket, {
        headers: {Authorization: 'Bearer ' + secret},
        signal: AbortSignal.timeout(30000),
      });
    } while (response.status === 202 && Date.now() < deadline);
    if (response.status === 202) throw Error('REPOINT_RUNTHROUGH_DEADLINE_EXCEEDED');
  }
  if (!response.ok) {
    const failure = await response.json().catch(() => ({}));
    throw Error('REPOINT_RUNTHROUGH_HTTP_' + response.status + ':' + String(failure.error || 'No failure details').slice(0, 300));
  }
  const {evidence, signature} = await response.json();
  const verdict = evaluateRunthroughEvidence({
    evidence, signature, secret,
    request: {...payload, manufacturing: lesson.manufacturing},
    now: now(),
  });
  // The fleet's final guard: the lesson's artifacts must not have changed
  // while the test ran.
  const reread = await request(supabaseUrl.replace(/\/$/, '') +
    '/rest/v1/ultimate_lesson_builds?select=artifacts&id=eq.' + encodeURIComponent(lesson.lessonBuildId), {
    headers: {apikey: supabaseKey, Authorization: 'Bearer ' + supabaseKey},
    signal: AbortSignal.timeout(30000),
  });
  const rereadRows = reread.ok ? await reread.json() : [];
  if (!rereadRows.length || canonicalHash(rereadRows[0].artifacts) !== lesson.artifactHash) {
    verdict.pass = false;
    verdict.problems = [...(verdict.problems || []), 'LESSON_CHANGED_DURING_TEST'];
  }
  return {
    pass: verdict.pass,
    summary: {
      lessonBuildId: lesson.lessonBuildId,
      courseId: lesson.courseId,
      lessonId: lesson.lessonId,
      testRunId: evidence?.testRunId || null,
      checkedAt: evidence?.checkedAt || null,
      durationSeconds: evidence?.durationSeconds ?? null,
      evidenceFiles: evidence?.evidenceFiles || [],
      results: verdict.results,
      failedChecks: verdict.failed || [],
      problems: verdict.problems || [],
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await repointCourseQaRunthrough();
    console.log(JSON.stringify(result, null, 1));
    if (!result.released) process.exitCode = 1;
  } catch (error) {
    const raw = String(error.message || '');
    const credentialShaped = /ya29\.|AIza|Bearer\s|password|private[_ ]?key/i.test(raw);
    const detail = /^[A-Za-z0-9_ :./'(),=%-]{1,300}$/.test(raw) && !credentialShaped ? raw : null;
    const reason = /^REPOINT_[A-Z_]+$/.test(raw) ? raw : 'REPOINT_UNAVAILABLE';
    console.error(JSON.stringify({service: SERVICE, reason, code: typeof error.code === 'string' ? error.code : null, detail}));
    process.exitCode = 1;
  }
}
