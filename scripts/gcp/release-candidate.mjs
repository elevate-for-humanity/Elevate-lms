import { inspectExactMainCI } from './require-exact-lms-ci.mjs';

const repository = 'elevate-for-humanity/Elevate-lms';
const shaPattern = /^[a-f0-9]{40}$/;

// Release candidate selection (owner ruling, Dec 27, 2026, reaffirmed
// 20:03 ET): a release pins the NEWEST commit on main with a COMPLETED,
// fully green Required CI — all jobs green including the CI Required
// Gate — even when main has since advanced past it. The former rule
// (admission only for the exact live tip) starved six consecutive tips
// in one evening: PARIS lands repair bursts every few minutes, each
// landing re-pinned the target mid-cycle, and no release ever fired —
// the store sat a full release behind while every other service
// advanced. The pinned SHA is an ancestor of main by construction (it
// is selected from main's own commit list), so deploying it is always
// deploying main's own tested history; the next green candidate
// supersedes it for the NEXT release, never mid-release.
//
// "Fully green" is judged by the same evidence the LMS gate uses
// (inspectExactMainCI): a completed CI run for the exact SHA whose
// conclusion is success AND whose CI Required Gate job concluded
// success, with a newer completed failure for the same SHA failing the
// SHA closed. A cancelled or still-running CI is the absence of a
// verdict, not a green one.
export const RELEASE_CANDIDATE_WALK_LIMIT = 12;

async function apiJson(request, token, path) {
  const response = await request('https://api.github.com/repos/' + repository + '/' + path, {
    method: 'GET',
    redirect: 'error',
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error('RELEASE_CANDIDATE_GITHUB_HTTP_' + response.status);
  return response.json();
}

export async function listMainCommits({ token, request = fetch, walkLimit = RELEASE_CANDIDATE_WALK_LIMIT } = {}) {
  if (!token?.trim()) throw Error('RELEASE_CANDIDATE_IDENTITY_REQUIRED');
  const data = await apiJson(request, token, `commits?sha=main&per_page=${walkLimit}`);
  if (!Array.isArray(data)) throw Error('RELEASE_CANDIDATE_COMMIT_INVENTORY_UNAVAILABLE');
  return data.map(commit => commit?.sha).filter(sha => shaPattern.test(sha || ''));
}

// The newest commit on main (by main's own commit order) whose exact-SHA
// CI is verified fully green, or null when no commit in the walk window
// qualifies. Commits whose CI failed, is pending, was cancelled, or has
// not run are skipped — they are not green, and an older green commit
// behind them is still the newest GREEN candidate.
export async function selectNewestGreenCandidate({ token, request = fetch, walkLimit = RELEASE_CANDIDATE_WALK_LIMIT } = {}) {
  const commits = await listMainCommits({ token, request, walkLimit });
  for (const sha of commits) {
    let ci = null;
    try {
      ci = await inspectExactMainCI({ sha, token, request });
    } catch {
      // A completed failure newer than any success fails this SHA
      // closed (inspectExactMainCI throws); it is not a candidate.
      continue;
    }
    if (ci?.status === 'verified') return { sha, ciRunId: ci.runId, tip: commits[0] ?? null };
  }
  return null;
}

// For the CI-completion handoff: does a commit NEWER than `sha` on main
// already hold verified green CI? Returns that newer commit's SHA, or
// null. The walk stops at `sha` itself; a `sha` older than the walk
// window simply has every window commit checked against it.
export async function findNewerGreenCandidate({ token, request = fetch, sha, walkLimit = RELEASE_CANDIDATE_WALK_LIMIT } = {}) {
  if (!shaPattern.test(sha || '')) throw Error('RELEASE_CANDIDATE_IDENTITY_REQUIRED');
  const commits = await listMainCommits({ token, request, walkLimit });
  for (const commit of commits) {
    if (commit === sha) return null;
    let ci = null;
    try {
      ci = await inspectExactMainCI({ sha: commit, token, request });
    } catch {
      continue;
    }
    if (ci?.status === 'verified') return { sha: commit, ciRunId: ci.runId };
  }
  return null;
}

// True when `descendant` is `ancestor` itself or has it in its history
// (compare status 'identical' or 'ahead'). Used for forward-only
// admission: a candidate may only be deployed over a live revision that
// is its own ancestor — never over a newer one.
export async function isAncestorOrEqual({ token, request = fetch, ancestor, descendant } = {}) {
  if (!shaPattern.test(ancestor || '') || !shaPattern.test(descendant || '')) {
    throw Error('RELEASE_CANDIDATE_IDENTITY_REQUIRED');
  }
  if (ancestor === descendant) return true;
  const data = await apiJson(request, token, `compare/${ancestor}...${descendant}`);
  return data?.status === 'ahead' || data?.status === 'identical';
}
