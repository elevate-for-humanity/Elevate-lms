import { requireMarketingReader } from './require-marketing-reader.mjs';
import { waitForReviewedSchemaRelease } from './require-reviewed-schema-release.mjs';
import { google } from './runtime-config.mjs';
import { pathToFileURL } from 'node:url';
const project='elegant-racer-299721',region=process.env.CANDIDATE_REGION||'us-central1';
if(!['us-central1','us-east1'].includes(region))throw Error('Unsupported public runtime region');
function gcloud(args){const result=google([...args,'--project='+project,'--format=json']);return result.trim()?JSON.parse(result):{};}
function trafficRows(state) {
  return [...(state.spec?.traffic || []), ...(state.status?.traffic || [])].map(item => ({
    ...item, revisionName: item.revisionName || (item.latestRevision ? state.status?.latestCreatedRevisionName : undefined),
  }));
}

export function unusedCandidateTags(state, exceptTag, protectedRevisions = []) {
  const rows = trafficRows(state);
  const serving = new Set(rows.filter(item => item.percent > 0).map(item => item.revisionName));
  const protectedNames = new Set(protectedRevisions);
  const tags = new Map();
  // startup-gen2 is the temporary test tag created by recover-startup-runtime.mjs.
  for (const item of rows) {
    if ((!/^c-[a-f0-9]{12}$/.test(item.tag || '') && item.tag !== 'startup-gen2') || !item.revisionName) continue;
    const revisions = tags.get(item.tag) || new Set();
    revisions.add(item.revisionName);
    tags.set(item.tag, revisions);
  }
  return [...tags].filter(([tag, revisions]) => tag !== exceptTag && revisions.size === 1 &&
    ![...revisions].some(name => serving.has(name) || protectedNames.has(name)),
  ).map(([tag]) => tag);
}

function servingTraffic(state) {
  const totals = new Map();
  for (const item of state.status?.traffic || []) {
    if (item.percent > 0) totals.set(item.revisionName, (totals.get(item.revisionName) || 0) + item.percent);
  }
  return [...totals].sort(([a], [b]) => a.localeCompare(b));
}

function probeHttpStatus(value) {
  return Number.isInteger(value) && value >= 100 && value <= 599 ? value : null;
}

function servingTrafficJson(state) {
  return JSON.stringify(servingTraffic(state));
}

function assertTrafficUnchanged(before, after) {
  if (servingTrafficJson(before) !== servingTrafficJson(after)) {
    throw Error(`Serving traffic changed concurrently; activation stopped (before=${servingTrafficJson(before)}, after=${servingTrafficJson(after)})`);
  }
}

/**
 * The guard above judges an instantaneous pair of reads. Cloud Run status
 * traffic is eventually consistent, and a read taken immediately after
 * this script's own tag mutation can disagree with the read before it
 * without any other actor moving traffic (controller 52763809523: the
 * verified LMS candidate elevate-lms-00006-rpx was stopped by the guard
 * with no concurrent traffic writer in the window, and the old message
 * recorded nothing about what differed). Verify the STABLE state
 * instead: re-read until the serving map matches the snapshot or the
 * difference persists across every re-read. A genuine concurrent change
 * persists and still stops activation, with both maps in the message.
 */
async function assertTrafficSettled(before, describe, { attempts = 5, pause = (ms = 2000) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  let current = describe();
  for (let attempt = 1; attempt < attempts && servingTrafficJson(current) !== servingTrafficJson(before); attempt++) {
    await pause();
    current = describe();
  }
  assertTrafficUnchanged(before, current);
  return current;
}

/**
 * Release generated, zero-traffic candidate aliases before Cloud Run creates
 * another revision. The alias is temporary; the revision remains available.
 */
export async function cleanupUnusedCandidateTags({
  service, read = gcloud, pause = (ms = 2000) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  if (!/^elevate-(?:admin|marketing|lms|store)$/.test(service || '')) {
    throw Error('Exact managed Cloud Run service required');
  }
  const describe = () => read(['run', 'services', 'describe', service, '--region=' + region]);
  const update = (...flags) => read(['run', 'services', 'update-traffic', service, '--region=' + region, ...flags, '--quiet']);
  const before = describe();
  if (servingTraffic(before).reduce((sum, [, percent]) => sum + percent, 0) !== 100) {
    throw Error('Existing serving traffic must be fully resolved before candidate cleanup');
  }
  // Do not protect latestCreatedRevisionName here: after a failed deploy that
  // points at the zero-traffic candidate keeping regional resources allocated.
  // Candidate tags are temporary; rollback revisions and custom tags are kept.
  const staleTags = unusedCandidateTags(before);
  if (!staleTags.length) return { service, removedCandidateTags: [] };
  update('--remove-tags=' + staleTags.join(','));
  const after = await assertTrafficSettled(before, describe, { pause });
  if (trafficRows(after).some(item => staleTags.includes(item.tag))) {
    throw Error('Stale candidate tags remain after cleanup');
  }
  return { service, removedCandidateTags: staleTags };
}

/**
 * Verify a zero-traffic Admin candidate can mint a scoped App token from its
 * canonical encrypted dashboard settings before assigning production traffic.
 * The short-lived GitHub OIDC identity is never logged or persisted.
 */
export async function verifyAdminDashboardAppCandidate(candidateUrl,{request=fetch,environment=process.env,mode='app'}={}){
 const authUrl=environment.ACTIONS_ID_TOKEN_REQUEST_URL;
 const authBearer=environment.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
 if(!authUrl || !authBearer)throw Error('PARIS_APP_CANDIDATE_OIDC_UNAVAILABLE');
 let jwt;
 try{
  const url=new URL(authUrl);
  url.searchParams.set('audience','elevate-paris-code-repair');
  const identity=await request(url.toString(),{headers:{Authorization:'Bearer '+authBearer},
   cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!identity.ok)throw Error('not authorized');
  jwt=(await identity.json()).value;
 }catch{throw Error('PARIS_APP_CANDIDATE_OIDC_UNAVAILABLE');}
 if(typeof jwt!=='string' || jwt.split('.').length!==3)throw Error('PARIS_APP_CANDIDATE_OIDC_INVALID');
 let diagnostic;
 try{
  const response=await request(candidateUrl+'/api/cron/paris-code-repair',{
   method:'POST',headers:{Authorization:'Bearer '+jwt,'Content-Type':'application/json','Cache-Control':'no-store',...(mode==='workflow'?{'X-Paris-GitHub-Token':environment.GH_TOKEN}: {})},
   body:JSON.stringify({phase:mode==='workflow'?'auth-diagnostic':'app-auth-diagnostic'}),cache:'no-store',redirect:'error',
   signal:AbortSignal.timeout(20000),
  });
  if(!response.ok)throw Error('diagnostic rejected');
  diagnostic=await response.json();
 }catch{throw Error('PARIS_APP_CANDIDATE_DIAGNOSTIC_UNAVAILABLE');}
 if(mode==='workflow'){
  if(!environment.GH_TOKEN || diagnostic?.workflowAuthorization!=='temporary-job-v1' ||
     diagnostic?.plannerContinuation!=='durable-turn-v1' || diagnostic?.diagnosticVersion!==2 ||
     diagnostic?.repository?.ok!==true || diagnostic?.contents?.ok!==true || diagnostic?.workflow?.ok!==true){
    throw Error('PARIS_WORKFLOW_CANDIDATE_AUTHORIZATION_UNVERIFIED');
  }
  return {verified:true,source:'signed-workflow-job'};
 }
 if(diagnostic?.credentialSource!=='github-app-installation' || diagnostic?.diagnosticVersion!==2 ||
    diagnostic?.repository?.ok!==true || diagnostic?.contents?.ok!==true || diagnostic?.workflow?.ok!==true){
  throw Error('PARIS_APP_CANDIDATE_AUTHORIZATION_UNVERIFIED');
 }
 return {verified:true,source:'github-app-installation'};
}

/** Verify the existing scoped GitHub Actions job identity on the zero-traffic
 * candidate when no independent PARIS App signing key is available. */
export async function verifyAdminWorkflowCandidate(candidateUrl, options={}) {
 return verifyAdminDashboardAppCandidate(candidateUrl,{...options,mode:'workflow'});
}

export async function activateTestedRevision({
  service, revision, commit, read = gcloud, fetcher = fetch, attempts = 12,
  pause = () => new Promise(resolve => setTimeout(resolve, 2000)),
  report = entry => console.error(JSON.stringify(entry)),
}) {
  const services = {
    'elevate-marketing': 'marketing',
    'elevate-store': 'store',
    'elevate-admin': 'admin',
    'elevate-lms': 'lms',
  };
  if (!Object.hasOwn(services, service) || !new RegExp('^' + service + '-[a-z0-9-]+$').test(revision || '') || !/^[a-f0-9]{40}$/.test(commit || '')) {
    throw Error('Exact service, revision and immutable commit required');
  }
  const metadata = read(['run', 'revisions', 'describe', revision, '--region=' + region]);
  if (!/@sha256:[a-f0-9]{64}$/.test(metadata.spec?.containers?.[0]?.image || '')) throw Error('Candidate image must be immutable');
  const describe = () => read(['run', 'services', 'describe', service, '--region=' + region]);
  const update = (...flags) => read(['run', 'services', 'update-traffic', service, '--region=' + region, ...flags, '--quiet']);
  const before = describe();
  if (servingTraffic(before).reduce((sum, [, percent]) => sum + percent, 0) !== 100) {
    throw Error('Existing serving traffic must be fully resolved before activation');
  }
  const tag = 'c-' + commit.slice(0, 12);
  // Revision-level minimum instances also run for zero-percent tagged revisions.
  // Keep images for rollback, custom tags, serving/requested traffic, and a newer
  // release's latest revision. Ambiguous spec/status mappings are never removed.
  const obsoleteTags = unusedCandidateTags(before, tag, [revision, before.status?.latestCreatedRevisionName]);
  const releaseFailedTag = async () => {
    const current = describe();
    const mappings = trafficRows(current).filter(item => item.tag === tag);
    if (mappings.length && mappings.every(item => item.revisionName === revision) && unusedCandidateTags(current).includes(tag)) {
      update('--remove-tags=' + tag);
      await assertTrafficSettled(current, describe, { pause });
    }
  };
  try {
    // A pinned latest-ready revision is not proof that this exact candidate works.
    update(...(obsoleteTags.length ? ['--remove-tags=' + obsoleteTags.join(',')] : []), '--update-tags=' + tag + '=' + revision);
    const tagged = await assertTrafficSettled(before, describe, { pause });
    const candidate = tagged.status?.traffic?.find(item => item.tag === tag && item.revisionName === revision);
    if (!candidate?.url || new URL(candidate.url).protocol !== 'https:' || !new URL(candidate.url).hostname.endsWith('.run.app')) {
      throw Error('Google candidate URL unavailable; public traffic unchanged');
    }
    let passed = false;
    let lastProbe;
    for (let attempt = 0; attempt < attempts; attempt++) {
      lastProbe = { attempt: attempt + 1, responseParsed: false };
      try {
        const response = await fetcher(candidate.url + '/api/health', {
          cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000),
        });
        lastProbe.httpStatus = probeHttpStatus(response.status);
        lastProbe.responseOk = response.ok === true;
        const state = await response.json();
        lastProbe = {
          ...lastProbe, responseParsed: true,
          correctCommit: (state?.commitSha || state?.commit || state?.sha) === commit,
          correctRevision: state?.revision === revision,
          correctService: state?.service === services[service],
          healthy: state?.healthy === true, ready: state?.ready === true,
          configurationReady: state?.configuration?.ok === true,
          supabaseReady: state?.dependencies?.supabase?.ok === true,
          supabaseStatus: probeHttpStatus(state?.dependencies?.supabase?.status),
          authReady: state?.dependencies?.supabase?.checks?.auth?.ok === true,
          authStatus: probeHttpStatus(state?.dependencies?.supabase?.checks?.auth?.status),
          databaseReady: state?.dependencies?.supabase?.checks?.database?.ok === true,
          databaseStatus: probeHttpStatus(state?.dependencies?.supabase?.checks?.database?.status),
          missingConfiguration: ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'BUILD_COMMIT']
            .filter(name => Array.isArray(state?.configuration?.missing) && state.configuration.missing.includes(name)),
        };
        if (response.ok && state && typeof state === 'object') {
          const actual = state.commitSha || state.commit || state.sha;
          if (actual !== commit) throw Error('Candidate served wrong immutable commit');
          if (state.revision === revision && state.service === services[service] && state.healthy === true && state.ready === true &&
              state.configuration?.ok === true && state.dependencies?.supabase?.ok === true) {
            passed = true;
            break;
          }
        }
      } catch (error) {
        lastProbe.error = ['AbortError', 'TimeoutError'].includes(error?.name) ? 'request_timeout'
          : error?.name === 'SyntaxError' ? 'invalid_json' : 'request_failed';
        if (error.message === 'Candidate served wrong immutable commit') throw error;
      }
      if (attempt + 1 < attempts) await pause();
    }
    if (!passed) {
      // Emit only fixed flags and request status. Never log response bodies,
      // candidate URLs, provider errors or credentials.
      report({ event: 'candidate_health_failed', service, revision, commit, lastProbe });
      throw Error('Exact candidate failed runtime health; public traffic unchanged');
    }
    if(service==='elevate-admin' && process.env.PARIS_GITHUB_APP_SOURCE==='dashboard'){
      await verifyAdminDashboardAppCandidate(candidate.url,{request:fetcher});
    }
    if(service==='elevate-admin' && process.env.PARIS_GITHUB_APP_SOURCE==='workflow'){
      await verifyAdminWorkflowCandidate(candidate.url,{request:fetcher});
    }
    const current = await assertTrafficSettled(before, describe, { pause });
    if (current.status?.latestCreatedRevisionName !== before.status?.latestCreatedRevisionName) {
      throw Error('Newer revision created concurrently; activation stopped');
    }
    update('--to-revisions=' + revision + '=100');
    const after = describe();
    if (JSON.stringify(servingTraffic(after)) !== JSON.stringify([[revision, 100]])) {
      throw Error('Exact candidate traffic assignment not confirmed');
    }
    // After verified promotion, the formerly serving generated/startup test tag
    // can be released without deleting its rollback revision.
    const retiredTags = unusedCandidateTags(after, tag, [after.status?.latestCreatedRevisionName]);
    if (retiredTags.length) {
      update('--remove-tags=' + retiredTags.join(','));
      await assertTrafficSettled(after, describe, { pause });
    }
    return { service, revision, commit, candidateUrl: candidate.url, candidateHealthy: true, traffic: 100,
      retiredCandidateTags: [...new Set([...obsoleteTags, ...retiredTags])] };
  } catch (error) {
    // Cloud Run can apply the tag even when the command subsequently reports a
    // startup/quota failure. Read it back and release only our non-serving tag.
    try { await releaseFailedTag(); } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], error.message + '; candidate tag cleanup also needs retry');
    }
    throw error;
  }
}

export function assertProductionActivationAuthority(env){
  const controller='elevate-for-humanity/Elevate-lms/.github/workflows/release-approved-google-web.yml@refs/heads/main';
  // Judge the PINNED commit, not the dispatch tip. Admission (owner ruling,
  // Dec 27, 2026) pins the newest fully green commit, which may sit behind
  // the main tip at dispatch; schema-admission claims that pin and every
  // controller child carries it as IMAGE_SHA / RELEASE_PINNED_SHA, while
  // GITHUB_SHA in these nested jobs is the dispatch tip. The former
  // GITHUB_SHA === sha equality therefore refused every pinned-behind-tip
  // release at activation (controller 52587152990: pin 6accdc6577,
  // dispatch tip 31fd9334e) -- the same identity error already corrected in
  // require-reviewed-schema-release.mjs (controller 52452177903) and in
  // prune-web-release-requests.mjs nativeWebGuard (8cb02c94). The authority
  // boundary is unchanged: only the approved controller's workflow_dispatch
  // run on main may activate, and the schema-receipt wait in the CLI entry
  // below binds the returned pin to this run's own release claim.
  const sha=env.IMAGE_SHA||env.RELEASE_PINNED_SHA||env.GITHUB_SHA;
  if(env.GITHUB_WORKFLOW_REF!==controller||env.GITHUB_REF!=='refs/heads/main'||env.GITHUB_EVENT_NAME!=='workflow_dispatch'||
     !/^[a-f0-9]{40}$/.test(sha||''))throw Error('ACTIVATION_APPROVED_CONTROLLER_REQUIRED');
  return sha;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Every normal web workflow, including independent push/manual releases,
  // requires the controller's successful schema receipt before traffic changes.
  const approvalSha=assertProductionActivationAuthority(process.env);
  // Bind the pin's schema receipt to THIS controller run: the claim the
  // receipt verifies names its owning run, and a receipt owned by another
  // run must not activate traffic from this one. GITHUB_RUN_ID in a nested
  // controller child job is the controller's own run id -- the same
  // identity nativeWebGuard enforces for the pinned claim.
  const controllerRunId=Number(process.env.GITHUB_RUN_ID);
  const schema = await waitForReviewedSchemaRelease({ sha: approvalSha, token: process.env.GH_TOKEN,
    ...(Number.isSafeInteger(controllerRunId) && controllerRunId > 0 ? { expectedControllerId: controllerRunId } : {}) });
  // Fail closed immediately: waiting here would block Marketing's shared lock.
  if (schema.schemaRequired !== false && (process.env.CANDIDATE_SERVICE || 'elevate-marketing') !== 'elevate-marketing') {
    await requireMarketingReader({sha: approvalSha});
  }
  console.log(JSON.stringify(await activateTestedRevision({
    service: process.env.CANDIDATE_SERVICE || 'elevate-marketing',
    revision: process.env.CANDIDATE_REVISION,
    commit: approvalSha,
  })));
}
