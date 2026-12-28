import { readFileSync } from 'node:fs';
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
//
// QUARANTINE (owner rulings, Dec 28, 2026): "Push the red builds to
// the side and push through. If it fails, the red fails, everything
// else goes through, and then the red is fixed and pushed through
// after it's fixed. Never clog up the line from a red build." A build
// whose CI fails ONLY inside an area named in release-quarantine.json
// is therefore ADMISSIBLE: the failing area is recorded by name on the
// admission, set aside, and the rest of the build promotes; when the
// quarantined area's fix lands green, that build is fully green and
// promotes on the next admission like anything else. The match is
// strict — the entry's job must be among the failed run's failing
// jobs AND every substantive failure annotation on that job must
// carry the entry's failure signature — and the CI Required Gate's
// own failure is covered only as the rollup of covered jobs. The
// quarantine is a named, visible state (evaluateQuarantine below),
// never a silent skip, and it never weakens the failing tests: the
// companion ruling the same day — "Nothing should stay red; the red
// should always be investigated and fixed" — makes every entry carry
// a named investigation, a fix in motion or the one named blocker,
// and a movement timestamp; an entry aging without a fix moving is
// itself surfaced as a defect.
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
export async function selectNewestGreenCandidate({ token, request = fetch, walkLimit = RELEASE_CANDIDATE_WALK_LIMIT, quarantine } = {}) {
  const commits = await listMainCommits({ token, request, walkLimit });
  for (const sha of commits) {
    let ci = null;
    try {
      ci = await inspectExactMainCI({ sha, token, request });
    } catch (error) {
      // A completed failure newer than any success fails this SHA
      // closed (inspectExactMainCI throws) — UNLESS every failure in
      // that run belongs to a named quarantine entry, in which case
      // the SHA is admissible with the red area recorded and set
      // aside (owner ruling, Dec 28, 2026; see the header comment).
      const admission = await quarantineAdmissionFor(error, { token, request, quarantine }).catch(() => null);
      if (admission) return { sha, ciRunId: admission.runId, tip: commits[0] ?? null, quarantine: admission };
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
export async function findNewerGreenCandidate({ token, request = fetch, sha, walkLimit = RELEASE_CANDIDATE_WALK_LIMIT, quarantine } = {}) {
  if (!shaPattern.test(sha || '')) throw Error('RELEASE_CANDIDATE_IDENTITY_REQUIRED');
  const commits = await listMainCommits({ token, request, walkLimit });
  for (const commit of commits) {
    if (commit === sha) return null;
    let ci = null;
    try {
      ci = await inspectExactMainCI({ sha: commit, token, request });
    } catch (error) {
      // A newer commit admissible under a named quarantine is still a
      // newer admissible candidate (same rule as selection).
      const admission = await quarantineAdmissionFor(error, { token, request, quarantine }).catch(() => null);
      if (admission) return { sha: commit, ciRunId: admission.runId, quarantine: admission };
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

// ---------------------------------------------------------------------------
// Named release quarantine (owner rulings, Dec 28, 2026 — see header).
// The registry lives beside this module in release-quarantine.json and
// is the single named record of which areas stand red-but-set-aside.

export const RELEASE_QUARANTINE_DEFAULT_MAX_AGE_HOURS = 24;
const requiredGateJob = 'CI Required Gate';

// Read the registry. A MISSING file is a legitimate empty registry
// (no quarantine in force); a CORRUPT one throws — a broken registry
// must be loud, never a silent widening or narrowing of admission.
export function loadReleaseQuarantine() {
  let raw;
  try {
    raw = readFileSync(new URL('./release-quarantine.json', import.meta.url), 'utf8');
  } catch {
    return [];
  }
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed?.entries)) throw Error('RELEASE_QUARANTINE_REGISTRY_INVALID');
  return parsed.entries;
}

// The companion rule made mechanical: an entry must carry (a) a named
// investigation, (b) a fix in motion with its detail, or the one named
// blocker, and the proof that named it red. Returns defect codes; an
// empty list means the entry is a lawful, visible quarantine.
export function validateQuarantineEntry(entry) {
  const defects = [];
  if (!entry?.id || !entry?.area) defects.push('RELEASE_QUARANTINE_ENTRY_UNNAMED');
  if (!entry?.since || Number.isNaN(Date.parse(entry.since))) defects.push('RELEASE_QUARANTINE_SINCE_MISSING');
  if (!Number.isInteger(entry?.provedRedBy?.runId)) defects.push('RELEASE_QUARANTINE_PROOF_MISSING');
  if (!entry?.investigation?.name) defects.push('RELEASE_QUARANTINE_INVESTIGATION_MISSING');
  if (!['in-motion', 'blocked'].includes(entry?.fix?.state)) defects.push('RELEASE_QUARANTINE_FIX_STATE_MISSING');
  if (entry?.fix?.state === 'in-motion' && !entry?.fix?.detail) defects.push('RELEASE_QUARANTINE_FIX_UNNAMED');
  if (entry?.fix?.state === 'blocked' && !entry?.fix?.blocker) defects.push('RELEASE_QUARANTINE_BLOCKER_UNNAMED');
  return defects;
}

// Surface every entry with its age. An entry whose fix has not moved
// within its allowance (default 24h) is DEFECTIVE — quarantine
// protects the line; it does not retire the failure, and an aging,
// unmoving entry is itself a defect the machinery names.
export function evaluateQuarantine(entries, now = new Date()) {
  return (entries || []).map(entry => {
    const defects = validateQuarantineEntry(entry);
    const maxAgeHours = entry?.maxAgeHoursWithoutMovement ?? RELEASE_QUARANTINE_DEFAULT_MAX_AGE_HOURS;
    const lastMovement = Date.parse(entry?.fix?.lastMovementAt || entry?.since || '');
    const ageHours = Number.isNaN(lastMovement) ? null : Math.max(0, (now.getTime() - lastMovement) / 3600000);
    if (ageHours !== null && ageHours > maxAgeHours) defects.push('RELEASE_QUARANTINE_STALE_NO_FIX_MOVEMENT');
    return {
      id: entry?.id ?? null,
      area: entry?.area ?? null,
      since: entry?.since ?? null,
      provedRedBy: entry?.provedRedBy ?? null,
      investigation: entry?.investigation ?? null,
      fix: entry?.fix ?? null,
      hoursSinceMovement: ageHours === null ? null : Math.round(ageHours * 10) / 10,
      defects,
    };
  });
}

// Does one failing job belong entirely to one quarantine entry? The
// entry's job must match, and EVERY substantive failure annotation on
// the job must carry the entry's failure signature (the generic
// "Process completed with exit code N" annotation carries no area
// information and is not counted either way). Any other failure
// signature on the same job leaves the job uncovered — fail closed.
async function matchQuarantineEntry(job, { token, request, quarantine }) {
  const candidates = (quarantine || []).filter(entry => entry?.job === job.name && entry?.failureSignature);
  if (!candidates.length) return null;
  const annotations = await apiJson(request, token, `check-runs/${job.id}/annotations?per_page=100`);
  if (!Array.isArray(annotations)) throw Error('RELEASE_QUARANTINE_ANNOTATIONS_UNAVAILABLE');
  const substantive = annotations.filter(annotation =>
    annotation?.annotation_level === 'failure' &&
    !/^Process completed with exit code/.test(annotation?.message || ''));
  if (!substantive.length) return null;
  return candidates.find(entry => substantive.every(annotation =>
    `${annotation?.title || ''}\n${annotation?.message || ''}`.includes(entry.failureSignature))) || null;
}

// Judge one failed CI run against the registry. Returns the admission
// record — which entries cover which failing jobs — when EVERY
// failing job is covered, or null when any failure stands outside a
// named quarantine. The CI Required Gate is a rollup, not an area:
// its failure is covered exactly when the jobs it rolls up are.
export async function inspectQuarantineAdmission({ runId, token, request = fetch, quarantine = [] } = {}) {
  if (!token?.trim() || !Number.isInteger(runId)) throw Error('RELEASE_CANDIDATE_IDENTITY_REQUIRED');
  const data = await apiJson(request, token, `actions/runs/${runId}/jobs?per_page=100`);
  if (!Array.isArray(data?.jobs)) throw Error('RELEASE_QUARANTINE_JOBS_UNAVAILABLE');
  const failing = data.jobs.filter(job => job.status === 'completed' && job.conclusion === 'failure');
  if (!failing.length) return null;
  const admitted = [];
  for (const job of failing) {
    if (job.name === requiredGateJob) continue;
    const entry = await matchQuarantineEntry(job, { token, request, quarantine });
    if (!entry) return null;
    admitted.push({ entryId: entry.id, area: entry.area, job: job.name, jobId: job.id });
  }
  if (!admitted.length) return null;
  return { runId, admitted };
}

// The bridge from inspectExactMainCI's coded failure (which names the
// failed run) to a quarantine admission for that exact run. Any other
// error — pending, cancelled, transport — is not a quarantine case.
async function quarantineAdmissionFor(error, { token, request, quarantine }) {
  const match = /^LMS_RELEASE_REQUIRED_(?:CI|GATE)_FAILED:(\d+)$/.exec(error?.message || '');
  if (!match) return null;
  const entries = quarantine ?? loadReleaseQuarantine();
  if (!entries.length) return null;
  return inspectQuarantineAdmission({ runId: Number(match[1]), token, request, quarantine: entries });
}
