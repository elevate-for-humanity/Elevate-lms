import { readFileSync } from 'node:fs';
import { inspectExactMainCI, inspectSurfaceMainCI, isBlockingSharedJob, RELEASE_SURFACES } from './require-exact-lms-ci.mjs';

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

// Which standing register entries has a judged CI run proven green?
// An entry retires exactly when its job stands in that run's job list
// with conclusion 'success' — the mechanical definition of "the check
// turned green", and the only event that may clear an entry: a job
// still failing, a job absent from the run (renamed, not scheduled),
// or a job that did not complete keeps its entry standing. Retirement
// is earned by a green verdict, never assumed from silence.
export function quarantineRetirements(entries, jobs) {
  const conclusions = new Map();
  for (const job of jobs ?? []) {
    if (job?.name && job.status === 'completed') conclusions.set(job.name, job.conclusion);
  }
  return (entries ?? [])
    .filter(entry => entry?.id && entry?.job && conclusions.get(entry.job) === 'success')
    .map(entry => ({ id: entry.id, job: entry.job }));
}

// Does one failing job belong entirely to one quarantine entry? The
// entry's job must match, and EVERY substantive failure annotation on
// the job must carry the entry's failure signature (the generic
// "Process completed with exit code N" annotation carries no area
// information and is not counted either way). Any other failure
// signature on the same job leaves the job uncovered — fail closed.
export async function matchQuarantineEntry(job, { token, request, quarantine }) {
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
  // A blocking shared check (security/privacy/functional — owner
  // scrutiny, Dec 30, 2026) can never be covered by a registry entry,
  // on this legacy path any more than on the per-surface path: if one
  // is red, the run is not admissible, full stop.
  if (failing.some(job => job.name !== requiredGateJob && isBlockingSharedJob(job.name))) return null;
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

// ---------------------------------------------------------------------------
// Per-surface candidate selection (owner ruling, Dec 30, 2026 — see the
// header in require-exact-lms-ci.mjs). A candidate no longer needs a
// fully green build: it is the newest commit whose judged CI leaves at
// least one surface promotable. Promotable means green, or green but
// for ADVISORY shared reds (those are quarantined — registered below
// and repaired after), or red in its own checks ONLY inside an area a
// named registry entry already covers (the Dec 28 rule, applied per
// surface). A red BLOCKING shared check (security/privacy/functional
// — owner scrutiny, Dec 30, 2026) holds every surface and is never
// registry-covered. A surface red in its own checks and not covered is HELD
// at its current build and named in the admission; it never blocks
// the other surfaces. inspectSurfaceCandidate returns null only when
// the SHA has no judged CI verdict to classify; a judged SHA always
// returns its per-surface record, even when nothing on it promotes.
export async function inspectSurfaceCandidate({ sha, token, request = fetch, quarantine, judged } = {}) {
  let state = judged;
  if (!state) {
    try {
      state = await inspectSurfaceMainCI({ sha, token, request });
    } catch { return null; }
  }
  if (state?.status !== 'judged') return null;
  if (state.conclusion === 'success') {
    return { sha, ciRunId: state.runId, fullyGreen: true, surfaces: state.surfaces,
      promoted: [...RELEASE_SURFACES], held: [], failingJobs: [], sharedFailures: [] };
  }
  const entries = quarantine ?? loadReleaseQuarantine();
  const surfaces = {};
  const held = [];
  const promoted = [];
  for (const surface of RELEASE_SURFACES) {
    const verdict = state.surfaces[surface];
    if (verdict.state === 'red') {
      // Dec 28 coverage, per surface: every failing app job of this
      // surface must be covered by a named registry entry (strict
      // job + failure-signature match, as before).
      const failedJobs = state.failingJobs.filter(job => job.kind === 'app' && job.surface === surface);
      const coveredBy = [];
      let covered = failedJobs.length > 0;
      for (const job of failedJobs) {
        const entry = await matchQuarantineEntry(job, { token, request, quarantine: entries }).catch(() => null);
        if (!entry) { covered = false; break; }
        coveredBy.push(entry.id);
      }
      if (covered) {
        surfaces[surface] = { ...verdict, state: 'quarantined', coveredBy };
        promoted.push(surface);
      } else {
        surfaces[surface] = verdict;
        held.push({ surface, reason: 'ci_red', failedJobs: verdict.failedAppJobs });
      }
    } else if (verdict.state === 'blocked') {
      // A security/privacy/functional shared check is red (owner
      // scrutiny, Dec 30, 2026): the surface holds at its current
      // build. Registry coverage never applies — the Dec 28
      // quarantine covers a surface's own app areas, not the gates
      // that vouch for the whole build.
      surfaces[surface] = verdict;
      held.push({ surface, reason: 'blocking_shared_red', failedJobs: verdict.blockingSharedFailures ?? [] });
    } else if (verdict.state === 'green' || verdict.state === 'quarantined') {
      surfaces[surface] = verdict;
      promoted.push(surface);
    } else {
      surfaces[surface] = verdict;
      held.push({ surface, reason: 'unevidenced', failedJobs: verdict.failedAppJobs });
    }
  }
  return { sha, ciRunId: state.runId, fullyGreen: false, surfaces, promoted, held,
    failingJobs: state.failingJobs, sharedFailures: state.sharedFailures };
}

// The newest judged build on main is THE candidate (owner restatement,
// Dec 30, 2026): acceptance is at the BUILD level — no build is rejected
// wholesale for red checks, ever. The walk stops at the first commit
// whose CI has a verdict; that build is accepted, its green surfaces
// deploy, its red surfaces hold, and a repair is directed for every red
// on it. An older build is never substituted for a redder newer one:
// the held surfaces wait for the fix on the newest build, which carries
// every older change anyway. Returns null only when no commit in the
// walk window has a judged CI at all (CIs still running — a transient
// state the next pass re-reads). The candidate carries the quarantine
// entries its reds register (buildQuarantineEntries), so a red is
// named the moment it is judged, whether or not anything deploys.
export async function selectNewestSurfaceCandidate({ token, request = fetch, walkLimit = RELEASE_CANDIDATE_WALK_LIMIT, quarantine, now = new Date() } = {}) {
  const commits = await listMainCommits({ token, request, walkLimit });
  const judgedBySha = new Map();
  const judge = async sha => {
    if (!judgedBySha.has(sha)) {
      let state = null;
      try { state = await inspectSurfaceMainCI({ sha, token, request }); } catch { state = null; }
      judgedBySha.set(sha, state);
    }
    return judgedBySha.get(sha);
  };
  for (let index = 0; index < commits.length; index += 1) {
    const sha = commits[index];
    const candidate = await inspectSurfaceCandidate({ sha, token, request, quarantine, judged: await judge(sha) });
    if (!candidate) continue;
    candidate.tip = commits[0] ?? null;
    candidate.quarantineEntries = candidate.fullyGreen ? [] :
      await buildQuarantineEntries({ candidate, commits, index, judge, token, request, now, quarantine });
    return candidate;
  }
  return null;
}

// Best-effort failure signature for a failing job, from its check-run
// annotations: the first substantive failure annotation's file path
// (the field that names the area), else its title, else its first
// message line. The generic exit-code annotation carries no area
// information and is never used. When annotations carry nothing
// substantive (some jobs report only in their logs), the job name
// itself is the signature — the entry still names what's red, proved
// by run and SHA, even when the strict matcher cannot use it.
async function failureSignatureFor(job, { token, request }) {
  try {
    const annotations = await apiJson(request, token, `check-runs/${job.id}/annotations?per_page=100`);
    const substantive = (Array.isArray(annotations) ? annotations : []).filter(annotation =>
      annotation?.annotation_level === 'failure' &&
      !/^Process completed with exit code/.test(annotation?.message || ''));
    const first = substantive[0];
    if (first?.path && first.path !== '.github') return first.path;
    if (first?.title) return first.title.slice(0, 120);
    if (first?.message) return first.message.split('\n')[0].slice(0, 120);
  } catch { /* the job name is the fallback signature */ }
  return job.name;
}

// Build the named register entries for a candidate's reds (owner
// ruling, Dec 30, 2026): what's red (job + failure signature), the
// run and SHA that proved it, which commit introduced it (bisected
// over the walk window: the oldest consecutive red commit for that
// job, or null when the red predates the window), and which surface
// it holds (an app job holds its own surface; a shared job holds
// none — it is quarantined across all of them). An entry whose job
// already stands registered with a fix in motion is flagged
// alreadyRegistered so the register is never duplicated.
export async function buildQuarantineEntries({ candidate, commits, index, judge, token, request = fetch, now = new Date(), quarantine } = {}) {
  const entries = [];
  const existing = quarantine ?? loadReleaseQuarantine();
  for (const job of candidate.failingJobs ?? []) {
    const failureSignature = await failureSignatureFor(job, { token, request });
    let introducedBy = null;
    let lastRed = candidate.sha;
    for (let i = index + 1; i < commits.length; i += 1) {
      const older = await judge(commits[i]);
      if (older?.status !== 'judged') break;
      const fails = (older.failingJobs ?? []).some(failing => failing.name === job.name);
      if (!fails) { introducedBy = lastRed; break; }
      lastRed = commits[i];
    }
    const surfacesHeld = job.kind === 'app' ? [job.surface] : (job.blocking ? [...RELEASE_SURFACES] : []);
    const slug = `${job.name}-${failureSignature}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
    const alreadyRegistered = existing.some(entry =>
      entry?.job === job.name &&
      (entry?.failureSignature === failureSignature ||
        (entry?.fix?.state === 'in-motion' && entry?.fix?.lastMovementAt)));
    entries.push({
      id: slug || `release-red-${candidate.ciRunId}-${job.id}`,
      area: `${job.name} — ${failureSignature}`,
      job: job.name,
      failureSignature,
      since: now.toISOString(),
      provedRedBy: { runId: candidate.ciRunId, sha: candidate.sha },
      introducedBy,
      surfacesHeld,
      investigation: { name: 'Release quarantine — per-surface admission (owner ruling, Dec 30, 2026)', ref: 'gate-train/promotion-policy-fix-20261230.md' },
      fix: {
        state: 'in-motion',
        detail: job.blocking
          ? `Registered under per-surface admission: this security/privacy/functional gate is red at ${candidate.sha.slice(0, 10)} and holds EVERY surface at its current build (owner scrutiny, Dec 30, 2026 — a blocking shared check is never bypassed or registry-covered). The PARIS repair queue owns the fix; all surfaces promote on the first candidate whose CI is green for this gate.`
          : surfacesHeld.length
          ? `Registered under per-surface admission: this area is red at ${candidate.sha.slice(0, 10)} and holds ${surfacesHeld.join(', ')} at its current build while the green surfaces promote on the same candidate. The PARIS repair queue owns the fix; the held surface promotes on the first candidate whose CI is green for it.`
          : `Registered under per-surface admission: this shared area is red at ${candidate.sha.slice(0, 10)} and is quarantined — it holds no surface, and every surface whose own checks are green promotes on the same candidate. The PARIS repair queue owns the fix.`,
        lastMovementAt: now.toISOString(),
      },
      alreadyRegistered,
    });
  }
  return entries;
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
