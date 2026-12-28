import {isDeepStrictEqual} from 'node:util';
import {pathToFileURL} from 'node:url';
import {google, PROJECT} from './runtime-config.mjs';
import {inventoryStudioLiveState} from './inventory-studio-live-state.mjs';
import {browserConsumerBindings} from './release-empty-browser-aliases.mjs';

// Owner decision D5b (approved 2026-12-26): release the excess warm tagged
// revisions of elevate-studio-browser. The warmth policy sanctions exactly
// ONE warm routed revision for this service — the serving revision (its
// own warmth is the separate, still-pending decision D5). The Dec 25
// idle-browsers job released none of the other warm tags because its
// preservation checks only release EMPTY aliases and these carry
// QA/candidate state; the owner's D5b tap is the authorization to release
// them anyway. Revisions and images are retained — only the tags (the
// routing that makes each revision hold a warm instance) are removed, so
// the change is reversible by re-adding a tag.
//
// Discipline mirrors release-llm-excess-tag.mjs: verify the exact
// topology, require functional acceptance of the serving path before and
// after (the platform's own studio live-state inventory of the service's
// main endpoint), read back, and roll back (re-add the tags) on any
// readback or acceptance failure. One guard is NOT overridden by D5b: a
// tag that a live consumer binding still points at is load-bearing, not
// excess — it is reported by name and left in place.
const SERVICE = 'elevate-studio-browser';
const REGION = 'us-central1';

const servingPairs = state => (state?.status?.traffic || [])
  .filter(t => Number(t.percent || 0) > 0)
  .map(t => [t.revisionName, Number(t.percent || 0)])
  .sort((a, b) => a[0].localeCompare(b[0]));

const minScaleOf = (revisionsByName, revisionName) => {
  const rev = revisionsByName?.[revisionName];
  return String(rev?.minScale ?? rev?.metadata?.annotations?.['autoscaling.knative.dev/minScale'] ?? rev?.spec?.template?.metadata?.annotations?.['autoscaling.knative.dev/minScale'] ?? '0');
};

export function planBrowserTagRelease(state, revisionsByName, boundTags = new Set(), boundBy = {}) {
  const traffic = state?.status?.traffic || [];
  const serving = servingPairs(state);
  if (serving.length !== 1 || serving[0][1] !== 100) return {action: 'refuse', reason: 'SERVING_TOPOLOGY_UNVERIFIED'};
  const servingRevisions = new Set(serving.map(([name]) => name));
  const targets = [], protectedTags = [], coldTags = [], servingTags = [];
  for (const t of traffic) {
    if (!t.tag) continue;
    if (servingRevisions.has(t.revisionName)) { servingTags.push({tag: t.tag, revision: t.revisionName}); continue; }
    const min = minScaleOf(revisionsByName, t.revisionName);
    if (min === '0') { coldTags.push({tag: t.tag, revision: t.revisionName}); continue; }
    if (boundTags.has(t.tag)) { protectedTags.push({tag: t.tag, revision: t.revisionName, reason: 'consumer_binding', boundBy: boundBy[t.tag] || []}); continue; }
    targets.push({tag: t.tag, revision: t.revisionName, minScale: min});
  }
  if (!targets.length) return {action: 'unchanged', reason: protectedTags.length ? 'ALL_WARM_EXCESS_TAGS_BINDING_PROTECTED' : 'NO_WARM_EXCESS_TAGS', protectedTags, coldTags, servingTags};
  return {action: 'untag', targets, protectedTags, coldTags, servingTags, servingRevisions: [...servingRevisions]};
}

export async function releaseBrowserExcessTags({run = google, inventory = inventoryStudioLiveState, bindings = browserConsumerBindings} = {}) {
  const scope = ['--project=' + PROJECT, '--region=' + REGION];
  const readService = () => JSON.parse(run(['run', 'services', 'describe', SERVICE, ...scope, '--format=json']));
  const readRevisions = () => {
    const list = JSON.parse(run(['run', 'revisions', 'list', '--service=' + SERVICE, ...scope, '--format=json']));
    return Object.fromEntries(list.map(r => [r.metadata.name, {minScale: r.metadata?.annotations?.['autoscaling.knative.dev/minScale'] ?? r.spec?.template?.metadata?.annotations?.['autoscaling.knative.dev/minScale'] ?? '0'}]));
  };
  const boundTags = new Set();
  const boundBy = {};
  for (const binding of bindings(run)) {
    for (const m of String(binding?.value ?? '').matchAll(/https?:\/\/([a-z0-9-]+)---/g)) {
      boundTags.add(m[1]);
      (boundBy[m[1]] ||= []).push({consumer: binding?.consumer || null, variable: binding?.variable || null});
    }
  }
  const before = readService();
  const plan = planBrowserTagRelease(before, readRevisions(), boundTags, boundBy);
  if (plan.action === 'refuse') throw Error('BROWSER_UNTAG_' + plan.reason);
  if (plan.action === 'unchanged') return {service: SERVICE, unchanged: true, reason: plan.reason, protectedTags: plan.protectedTags, coldTagsLeftInPlace: plan.coldTags, servingTagsLeftInPlace: plan.servingTags};
  const healthy = state => state?.providerAuthStorage?.ready === true && state?.providerAuthStorage?.persistent === true;
  if (!healthy(await inventory({run}))) throw Error('BROWSER_UNTAG_FUNCTIONAL_ACCEPTANCE_REQUIRED');
  const servingBefore = servingPairs(before);
  try {
    run(['run', 'services', 'update-traffic', SERVICE, ...scope, '--remove-tags=' + plan.targets.map(t => t.tag).join(','), '--quiet']);
    const after = readService();
    const afterTraffic = after?.status?.traffic || [];
    if (plan.targets.some(t => afterTraffic.some(x => x.tag === t.tag))) throw Error('BROWSER_UNTAG_READBACK_FAILED');
    if (!isDeepStrictEqual(servingBefore, servingPairs(after))) throw Error('BROWSER_UNTAG_READBACK_FAILED');
    if (!isDeepStrictEqual(before.spec?.template, after.spec?.template)) throw Error('BROWSER_UNTAG_READBACK_FAILED');
    if (before.status?.latestCreatedRevisionName !== after.status?.latestCreatedRevisionName) throw Error('BROWSER_UNTAG_READBACK_FAILED');
    let postAcceptance = false;
    try { postAcceptance = healthy(await inventory({run})); } catch { postAcceptance = false; }
    if (!postAcceptance) throw Error('BROWSER_UNTAG_POST_ACCEPTANCE_FAILED');
    return {
      service: SERVICE,
      releasedTags: plan.targets,
      releasedWarmRevisions: [...new Set(plan.targets.map(t => t.revision))],
      protectedTags: plan.protectedTags,
      coldTagsLeftInPlace: plan.coldTags,
      servingTagsLeftInPlace: plan.servingTags,
      servingRevisions: plan.servingRevisions,
      servingWarmthPreserved: true,
      functionalAcceptance: true,
    };
  } catch (error) {
    try {
      const now = readService();
      const missing = plan.targets.filter(t => !(now?.status?.traffic || []).some(x => x.tag === t.tag));
      if (missing.length) run(['run', 'services', 'update-traffic', SERVICE, ...scope, '--update-tags=' + missing.map(t => t.tag + '=' + t.revision).join(','), '--quiet']);
      const restored = readService();
      if (plan.targets.some(t => !(restored?.status?.traffic || []).some(x => x.tag === t.tag && x.revisionName === t.revision))) throw Error('BROWSER_UNTAG_ROLLBACK_READBACK_FAILED');
    } catch { throw Error('BROWSER_UNTAG_ROLLBACK_FAILED'); }
    throw Error('BROWSER_UNTAG_CHANGE_ROLLED_BACK');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await releaseBrowserExcessTags();
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(JSON.stringify({service: SERVICE, reason: /^BROWSER_UNTAG_[A-Z_]+$/.test(error.message || '') ? error.message : 'BROWSER_UNTAG_UNAVAILABLE'}));
    process.exitCode = 1;
  }
}
