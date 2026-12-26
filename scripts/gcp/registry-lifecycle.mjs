import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

// Artifact Registry lifecycle, set IN THE REGISTRY ITSELF (native cleanup
// policies), so images stop accumulating forever instead of relying on a
// script remembering to run.
//
// Policy (mirrors the retention the platform already coded in
// cleanup-old-images.mjs, chosen from the deploy cadence in evidence:
// multiple production releases per day at peak, so 10 retained versions per
// package is several days of rollback depth):
//   keep-tagged    KEEP   every tagged image (deploys/rollbacks reference tags)
//   keep-recent-10 KEEP   the 10 most recent versions of every package
//   delete-old     DELETE untagged versions older than 7 days
// A version is deleted only when a DELETE policy matches AND no KEEP policy
// matches (registry semantics), so tagged and recent images are safe by
// construction.
//
// The repository was held in cleanup-policy DRY-RUN mode (the registry
// evaluated and logged what WOULD be deleted, and deleted nothing) until
// the owner approved the priced backlog decision D1 on 2026-12-26. The
// desired state below is therefore dry-run OFF: the policy now deletes
// for real, and the same policy keeps the repository at steady state
// forever — the backlog can never regrow.
export const PROJECT = 'elegant-racer-299721';
export const LOCATION = 'us-central1';
export const REPOSITORY = 'elevate';
export const KEEP_MOST_RECENT = 10;
export const DELETE_UNTAGGED_OLDER_THAN = '604800s'; // 7 days

export function desiredPolicies() {
  return {
    'keep-tagged': {action: 'KEEP', condition: {tagState: 'TAGGED'}},
    'keep-recent': {action: 'KEEP', mostRecentVersions: {keepCount: KEEP_MOST_RECENT}},
    'delete-old-untagged': {action: 'DELETE', condition: {tagState: 'UNTAGGED', olderThan: DELETE_UNTAGGED_OLDER_THAN}},
  };
}

export function policiesMatch(current, desired) {
  // The API echoes each policy back with a server-set "id" field inside it;
  // compare only the meaningful fields (action, condition, mostRecentVersions).
  const pick = v => {
    const o = {};
    for (const k of ['action', 'condition', 'mostRecentVersions']) if (v && v[k] !== undefined) o[k] = v[k];
    return JSON.stringify(o);
  };
  const norm = p => JSON.stringify(Object.entries(p || {}).sort().map(([k, v]) => [k, pick(v)]));
  return norm(current) === norm(desired);
}

const repoPath = `projects/${PROJECT}/locations/${LOCATION}/repositories/${REPOSITORY}`;

export async function readRepository(token, request = fetch) {
  const res = await request(`https://artifactregistry.googleapis.com/v1/${repoPath}`, {headers: {Authorization: 'Bearer ' + token}});
  if (!res.ok) throw Error('AR_REPO_READ_HTTP_' + res.status);
  return res.json();
}

export async function ensureLifecycle(token, request = fetch) {
  const before = await readRepository(token, request);
  const desired = desiredPolicies();
  const needsPolicies = !policiesMatch(before.cleanupPolicies, desired);
  // The API omits cleanupPolicyDryRun from the resource when it is false
  // (proto3 default), so "on" is the only state that reads back explicitly.
  const needsDryRun = before.cleanupPolicyDryRun === true;
  let patched = false;
  if (needsPolicies || needsDryRun) {
    const res = await request(`https://artifactregistry.googleapis.com/v1/${repoPath}?updateMask=cleanupPolicies,cleanupPolicyDryRun`, {
      method: 'PATCH',
      headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
      body: JSON.stringify({cleanupPolicies: desired, cleanupPolicyDryRun: false}),
    });
    if (!res.ok) throw Error('AR_REPO_PATCH_HTTP_' + res.status + ': ' + (await res.text()).slice(0, 300));
    patched = true;
  }
  const after = await readRepository(token, request);
  return {
    repository: repoPath,
    sizeBytesBefore: before.sizeBytes ?? null,
    sizeBytesAfter: after.sizeBytes ?? null,
    sizeGiBAfter: after.sizeBytes ? Math.round(after.sizeBytes / 1073741824 * 10) / 10 : null,
    patched,
    policiesVerified: policiesMatch(after.cleanupPolicies, desired),
    cleanupPolicyDryRun: after.cleanupPolicyDryRun ?? false,
    dryRunOffVerified: after.cleanupPolicyDryRun !== true,
    policies: after.cleanupPolicies,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const token = execFileSync('gcloud', ['auth', 'print-access-token'], {encoding: 'utf8', timeout: 60000}).trim();
  const result = await ensureLifecycle(token);
  console.log(JSON.stringify(result, null, 1));
  if (!result.policiesVerified || !result.dryRunOffVerified) { console.log('::error title=Registry lifecycle unverified::cleanup policies or dry-run-off did not read back as set'); process.exit(1); }
  console.log(`::notice title=Registry lifecycle::policies set on ${REPOSITORY} (keep ${KEEP_MOST_RECENT} recent + all tagged; delete untagged > 7d); DRY-RUN OFF (owner decision D1, approved 2026-12-26) — the policy now deletes for real and holds steady state`);
}

