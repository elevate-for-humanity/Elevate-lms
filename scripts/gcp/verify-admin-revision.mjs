import { pathToFileURL } from 'node:url';
import { classifyReadinessFailure } from './verify-runtime-readiness.mjs';

// The commit a deploy must be verified against is the release's
// pinned candidate, not the workflow run's dispatch head. Inside
// deploy-admin.yml (a workflow_call child of the release controller)
// GITHUB_SHA is the controller's head, while the revision is stamped
// and activated at RELEASE_PINNED_SHA; whenever the pin differs from
// the head — the normal case under the Dec 27, 2026 pin-newest-green
// ruling — demanding GITHUB_SHA asks the service for a commit it can
// never serve and the verification burns its whole budget on
// revision_mismatch (releases 52863537779 and 52877760697 both
// deployed and served their pinned revision while this step failed).
// Resolution order mirrors assertProductionActivationAuthority in
// activate-tested-public-revision.mjs: the image's own SHA first,
// then the release pin, then the run head as the bare fallback. The
// exact-commit + health contract in verifyAdminRevision is unchanged.
export function expectedAdminVerificationCommit(env = process.env) {
  return env.IMAGE_SHA || env.RELEASE_PINNED_SHA || env.GITHUB_SHA;
}

export async function verifyAdminRevision(base, commit, {
  request = fetch, pause = ms => new Promise(resolve => setTimeout(resolve, ms)), attempts = 24,
} = {}) {
  const url = new URL(base);
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.run.app') || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('Invalid Google Admin URL');
  if (!/^[a-f0-9]{40}$/.test(commit ?? '') || !Number.isInteger(attempts) || attempts < 1 || attempts > 24) throw new Error('Invalid Admin verification parameters');
  let lastReason = 'not_checked';
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await request(new URL('/api/health', url), {
        redirect: 'manual', signal: AbortSignal.timeout(15000), headers: { 'Cache-Control': 'no-cache' },
      });
      const body = await response.json().catch(() => ({}));
      lastReason = response.status !== 200 ? (
          response.status === 503 && body?.service === 'admin' && body.commit === commit
            ? body.dependencies?.supabase?.ok === false ? 'supabase_unready'
              : body.healthy === false ? 'health_contract_unmet' : 'http_503'
            : 'http_' + response.status)
        : body.service !== 'admin' ? 'service_mismatch'
        : body.commit !== commit ? 'revision_mismatch'
        : body.dependencies?.supabase?.ok !== true ? 'supabase_unready'
        : body.healthy !== true ? 'health_contract_unmet'
        : 'verified';
      if (response.status === 200 && body.service === 'admin' && body.commit === commit && body.healthy === true && body.dependencies?.supabase?.ok === true) {
        return { verified: true, commit, attempts: attempt };
      }
    } catch (error) {
      // Preserve only a sanitized failure category. Never log private URLs, tokens or provider bodies.
      lastReason = classifyReadinessFailure(error);
    }
    if (attempt < attempts) await pause(5000);
  }
  throw new Error('Exact Google Admin revision did not become healthy within the verification budget (' + lastReason + ')');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verifyAdminRevision(process.env.GOOGLE_ADMIN_URL, expectedAdminVerificationCommit())
    .then(result => console.log(JSON.stringify(result)))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
