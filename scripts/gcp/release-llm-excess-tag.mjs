import {pathToFileURL} from 'node:url';
import {google, PROJECT, loadGoogleConfig} from './runtime-config.mjs';
import {modelCredential} from './deploy-owned-llm.mjs';
import {acceptOwnedCpuModel} from './accept-owned-cpu-model.mjs';

// Owner order 2026-12-25 sanctions exactly ONE warm instance for the
// owned model (the serving revision, so the endpoint answers within
// deadline). The tripwire found a second routed revision holding a warm
// instance: the old memory-probe revision carrying the tag
// "elevate-owned-cpu-llm-mem". A revision holds min instances only while
// it is routed (a traffic percentage or a tag), so removing that tag
// releases exactly the excess warmth and touches nothing else: the
// serving revision, its 100% traffic, and its sanctioned warmth are
// untouched, and the change is reversible by re-adding the tag.
//
// Discipline mirrors reduce-model-idle.mjs: verify the exact topology,
// require functional acceptance before and after, read back, and roll
// back (re-add the tag) on any readback or acceptance failure.
const name = 'elevate-owned-cpu-llm';
const TAG = 'elevate-owned-cpu-llm-mem';

export function planUntag(state, revisionsByName) {
  const traffic = state?.status?.traffic || [];
  const serving = traffic.filter(t => (t.percent || 0) > 0);
  if (serving.length !== 1 || serving[0].percent !== 100) return {action: 'refuse', reason: 'SERVING_TOPOLOGY_UNVERIFIED'};
  const tagged = traffic.filter(t => t.tag);
  if (tagged.length !== 1 || tagged[0].tag !== TAG) return {action: 'refuse', reason: 'TAG_TOPOLOGY_UNVERIFIED'};
  const excess = tagged[0];
  if (excess.revisionName === serving[0].revisionName) return {action: 'refuse', reason: 'TAG_IS_ON_SERVING_REVISION'};
  const rev = revisionsByName?.[excess.revisionName];
  // A revision carries its minScale in its OWN metadata annotations
  // (gcloud run revisions describe); accept a caller-resolved minScale too.
  const min = rev?.minScale ?? rev?.metadata?.annotations?.['autoscaling.knative.dev/minScale'] ?? rev?.spec?.template?.metadata?.annotations?.['autoscaling.knative.dev/minScale'] ?? '0';
  if (min === '0') return {action: 'unchanged', reason: 'TAGGED_REVISION_ALREADY_COLD'};
  return {action: 'untag', servingRevision: serving[0].revisionName, excessRevision: excess.revisionName, excessMinScale: min};
}

export async function releaseLlmExcessTag({readService, readRevisions, updateTraffic, accept}) {
  const before = readService();
  const plan = planUntag(before, readRevisions());
  if (plan.action === 'refuse') throw Error('LLM_UNTAG_' + plan.reason);
  if (plan.action === 'unchanged') return {service: name, unchanged: true, reason: plan.reason};
  if ((await accept(before.status.url))?.passed !== true) throw Error('LLM_UNTAG_FUNCTIONAL_ACCEPTANCE_REQUIRED');
  try {
    updateTraffic(['--remove-tags=' + TAG]);
    const after = readService();
    const afterTraffic = after?.status?.traffic || [];
    if (afterTraffic.some(t => t.tag === TAG)) throw Error('LLM_UNTAG_READBACK_FAILED');
    const serving = afterTraffic.filter(t => (t.percent || 0) > 0);
    if (serving.length !== 1 || serving[0].percent !== 100 || serving[0].revisionName !== plan.servingRevision) throw Error('LLM_UNTAG_READBACK_FAILED');
    let postAcceptance = false;
    try { postAcceptance = (await accept(after.status.url))?.passed === true; } catch { postAcceptance = false; }
    if (!postAcceptance) throw Error('LLM_UNTAG_POST_ACCEPTANCE_FAILED');
    return {service: name, releasedTag: TAG, excessRevision: plan.excessRevision, excessMinScale: plan.excessMinScale, servingRevision: plan.servingRevision, servingWarmthPreserved: true, functionalAcceptance: true};
  } catch (error) {
    try {
      updateTraffic(['--update-tags=' + TAG + '=' + plan.excessRevision]);
      const restored = readService();
      if (!(restored?.status?.traffic || []).some(t => t.tag === TAG && t.revisionName === plan.excessRevision)) throw Error('LLM_UNTAG_ROLLBACK_READBACK_FAILED');
    } catch { throw Error('LLM_UNTAG_ROLLBACK_FAILED'); }
    throw Error('LLM_UNTAG_CHANGE_ROLLED_BACK');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const invokerToken = process.env.MODEL_INVOKER_TOKEN; if (!invokerToken) throw Error('LLM_UNTAG_INVOCATION_IDENTITY_REQUIRED');
    const credentialFor = modelCredential;
    const token = await credentialFor(loadGoogleConfig('admin'));
    const scope = ['--project=' + PROJECT, '--region=us-east1'];
    const readService = () => JSON.parse(google(['run', 'services', 'describe', name, ...scope, '--format=json']));
    const readRevisions = () => {
      const list = JSON.parse(google(['run', 'revisions', 'list', '--service=' + name, ...scope, '--format=json']));
      return Object.fromEntries(list.map(r => [r.metadata.name, {minScale: r.metadata?.annotations?.['autoscaling.knative.dev/minScale'] ?? '0'}]));
    };
    const result = await releaseLlmExcessTag({
      readService, readRevisions,
      updateTraffic: args => google(['run', 'services', 'update-traffic', name, ...scope, ...args, '--quiet']),
      accept: base => acceptOwnedCpuModel({base, token, invokerToken}),
    });
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(JSON.stringify({service: name, reason: /^LLM_UNTAG_[A-Z_]+$/.test(error.message || '') ? error.message : 'LLM_UNTAG_UNAVAILABLE'}));
    process.exitCode = 1;
  }
}
