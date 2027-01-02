import { pathToFileURL } from 'node:url';
import { selectNewestSurfaceCandidate, isAncestorOrEqual, quarantineRetirements, loadReleaseQuarantine } from './release-candidate.mjs';
import { inspectExactMainCI } from './require-exact-lms-ci.mjs';

const repository = 'elevate-for-humanity/Elevate-lms';
const releaseWorkflow = 'release-approved-google-web.yml';
const marketingVersionUrl = 'https://www.elevateforhumanity.org/api/version';
const adminVersionUrl = 'https://admin.elevateforhumanity.org/api/version';
const lmsVersionUrl = 'https://app.elevateforhumanity.org/api/version';
const storeHealthUrl = 'https://store.elevateforhumanity.org/api/health';
const claimTagPrefix = 'efh-approved-release-claim-';
const claimMessagePattern = /^elevate-approved-release:v(?:1:([1-9]\d{0,14})|2:([1-9]\d{0,14}):([1-9]\d{0,14}))/;
const activeStates = ['queued', 'in_progress', 'waiting', 'requested', 'pending'];
// A completed controller attempt settles before its outcome is judged final:
// deploys flip /api/version as revisions take traffic, and a transient
// failure (runner loss, a superseded schema job) must not be re-fired in a
// hot loop. After this window the director re-fires once per pass.
const SETTLE_WINDOW_MS = 30 * 60 * 1000;
// A release legitimately runs about an hour (builds plus the acceptance
// tail). A controller that has not updated in twice that is not busy, it is
// wedged; the director names it as a defect instead of deferring forever.
const STALL_WINDOW_MS = 2 * 60 * 60 * 1000;
// A controller GitHub has not promoted out of `pending` has materialized
// zero jobs: the workflow-level concurrency slot (queue: single) is held
// by the previous controller. Promotion is normally a seconds-long step
// once the slot frees, so a pending run older than this bound with no
// jobs is not "waiting its turn" — it is parked behind a predecessor
// that will not finish, and the heal below applies.
const PENDING_CONTROLLER_BOUND_MS = 20 * 60 * 1000;

// The automatic release director (owner regime, Dec 24-26, 2026).
//
// The CI-completion handoff (release-approved-web.mjs) fires the release
// controller for a commit at the moment its CI completes. It has no
// memory: a lost handoff, a controller whose deploy phase fails, or a
// tip whose CI is starved behind other work leaves production behind
// until some lane notices and drives a release by hand. This director
// is the standing backstop that closes that gap. On every pass it reads
// the only ground truth that counts — the live version of every web
// service — and, when production is behind the release candidate, with
// no controller already carrying it, dispatches the SAME release
// controller the handoff uses. Every gate stays where it lives: the
// hold variable still stops everything, and schema-admission (pinned
// revision, coalescing, the durable release lock) still authorizes each
// dispatch. The director decides *that* a release is owed; the
// controller still decides *whether* it may run.
//
// The candidate is NOT the live main tip (owner ruling, Dec 27, 2026,
// reaffirmed 20:03 ET): a release pins the NEWEST commit on main with a
// COMPLETED, fully green Required CI, even when main has since advanced
// past it. The exact-tip rule starved six consecutive tips in one
// evening — PARIS lands repair bursts every few minutes and each
// landing re-pinned the target mid-cycle — while the store sat a full
// release behind. The pinned SHA is an ancestor of main by construction
// (selected from main's own commit list), and forward-only admission
// (below) guarantees it is never deployed over a newer live revision.
//
// Per-surface admission (owner ruling, Dec 30, 2026): "Change what a
// promotion can pin — it doesn't have to just be a green build.
// Anything that's red, let everything green pass, and red you fix
// after the green passes. Do not block a build because it's not fully
// green." The fully-green rule above starved the whole train behind
// ONE red file: a candidate is now the newest commit whose judged CI
// leaves at least one surface promotable (selectNewestSurfaceCandidate).
// A surface red in its own checks is HELD at its current build — named
// in the verdict, registered in the quarantine, repaired after — while
// the green surfaces promote on the same candidate; a red shared check
// is quarantined and holds nothing. Forward-only is per surface: a
// surface serving a newer revision holds for that pin instead of
// blocking the whole dispatch. A fully green candidate behaves exactly
// as before (no holds, the same dispatch shape).
export async function directRelease({ env, request = fetch, now = Date.now(), quarantine }) {
  if (env.GOOGLE_RELEASE_HOLD !== 'false') return { status: 'held', deploymentVerified: false };
  if (!env.GH_TOKEN?.trim()) throw Error('RELEASE_WORKFLOW_TOKEN_REQUIRED');
  const headers = { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' };
  async function api(path, method = 'GET', body) {
    const response = await request(`https://api.github.com/repos/${repository}/${path}`, {
      method, headers, ...(body ? { body: JSON.stringify(body) } : {}), redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw Error(`RELEASE_GITHUB_HTTP_${response.status}`);
    return response.status === 204 ? null : response.json();
  }
  async function liveVersion(url, field = 'commitSha') {
    try {
      const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
      if (!response.ok) return null;
      const payload = await response.json();
      return /^[a-f0-9]{40}$/.test(payload?.[field] || '') ? payload[field] : null;
    } catch { return null; }
  }
  const head = await api('git/ref/heads/main');
  const tip = head.object?.sha;
  if (!/^[a-f0-9]{40}$/.test(tip || '')) throw Error('RELEASE_MAIN_TIP_UNVERIFIED');
  const [marketing, admin, lms, store] = await Promise.all([
    liveVersion(marketingVersionUrl), liveVersion(adminVersionUrl),
    liveVersion(lmsVersionUrl), liveVersion(storeHealthUrl, 'commit'),
  ]);
  const live = { marketing, admin, lms, store };
  const liveApps = Object.entries(live);
  // Director self-test hardening (owner ruling, Dec 30, 2026): the
  // workflow's own test step no longer gates this pass. When it failed,
  // the failure is registered HERE as a named red in the release
  // quarantine and directed to the PARIS repair queue — visible in the
  // register and carried in this pass's verdicts — while the pass still
  // evaluates and directs everything it safely can. A single failing
  // check inside the director's own validation must never again
  // silently abort the whole directing pass. Registration itself is
  // best-effort and never throws: a hardening path that could kill the
  // pass would be the same defect wearing a new coat.
  const selfTestOutcome = env.DIRECTOR_SELF_TEST_OUTCOME;
  let selfTestEntry = null;
  let selfTestReport = null;
  if (selfTestOutcome && selfTestOutcome !== 'success') {
    const job = 'Auto Release Director — self-test';
    const failureSignature = 'scripts/gcp/release-director.test.mjs';
    let alreadyRegistered = false;
    try {
      const existing = quarantine ?? loadReleaseQuarantine();
      alreadyRegistered = existing.some(entry => entry?.job === job &&
        (entry?.failureSignature === failureSignature ||
          (entry?.fix?.state === 'in-motion' && entry?.fix?.lastMovementAt)));
    } catch { alreadyRegistered = false; }
    selfTestEntry = {
      id: 'auto-release-director-self-test-scripts-gcp-release-director-test-mjs',
      area: `${job} — ${failureSignature}`,
      job,
      failureSignature,
      since: new Date(now).toISOString(),
      provedRedBy: { runId: Number.parseInt(env.GITHUB_RUN_ID ?? '', 10) || 0, sha: tip },
      introducedBy: null,
      surfacesHeld: [],
      investigation: { name: 'Release quarantine — director self-test hardening (owner ruling, Dec 30, 2026)', ref: 'gate-train/promotion-policy-fix-20261230.md' },
      fix: {
        state: 'in-motion',
        detail: 'The Auto Release Director test step failed on this pass. Under the hardening ruling the failure is registered as a named red and directed to the PARIS repair queue instead of aborting the directing pass: the director still evaluated and directed what it safely could on the same pass. The PARIS repair queue owns fixing the failing test — or the director code it caught.',
        lastMovementAt: new Date(now).toISOString(),
      },
      alreadyRegistered,
    };
    const sync = await syncQuarantineRegister([selfTestEntry], null);
    selfTestReport = { outcome: selfTestOutcome, entryId: selfTestEntry.id, state: alreadyRegistered ? 'already_directed' : 'directed', persisted: sync.persisted };
  }
  const selfTestSpread = selfTestReport ? { selfTest: selfTestReport } : {};
  if (liveApps.every(([, sha]) => sha === tip)) {
    return { status: 'current', commit: tip, live, deploymentVerified: true, ...selfTestSpread };
  }
  // The dispatch list is read before candidate selection: the pending-
  // controller heal below is train mechanics, not candidate admission —
  // the pending run was lawfully admitted when it was dispatched, and
  // unblocking it must not wait for a fresh green candidate to exist
  // (during a landing burst the admitted pin can fall outside the
  // candidate walk window while its controller is still parked).
  // Filtered server-side: this workflow's run list is mostly
  // CI-completion callback runs, and an unfiltered page could crowd
  // the one active dispatch out of the window exactly during the
  // landing bursts the director exists for.
  const controllerRuns = await api(`actions/workflows/${releaseWorkflow}/runs?event=workflow_dispatch&per_page=30`);
  const dispatches = (controllerRuns.workflow_runs ?? []).filter(r => r.event === 'workflow_dispatch');
  const pendingRun = dispatches.find(r => r.status === 'pending');
  if (pendingRun) {
    const heal = await healPendingController(pendingRun);
    if (heal?.action === 'cancelled_predecessor') {
      return { status: 'controller_unblocked', commit: pendingRun.head_sha, tip, live, controllerRunId: heal.pendingRunId,
        cancelledRunId: heal.cancelledRunId, cancelledSha: heal.cancelledSha, deploymentVerified: false };
    }
  }
  // The cancelled-CI heal is likewise mechanics, not admission: it runs
  // before candidate selection because a stranded tip CI is exactly the
  // state in which no candidate can ever come into existence.
  const ciHeal = await healCancelledTipCi();
  if (ciHeal) {
    return { status: 'cancelled_ci_refired', commit: tip, tip, live, cancelledCiRunId: ciHeal.cancelledRunId,
      deploymentVerified: false };
  }
  // This controller's run-level updated_at freezes while its jobs execute
  // (the jobs endpoint is the ground truth for this workflow), so a stall
  // judgement must consult job activity before it is believed. The extra
  // call is only made for a run that already looks stalled.
  async function lastActivity(run) {
    let latest = new Date(run.updated_at).getTime();
    if (now - latest < STALL_WINDOW_MS) return latest;
    try {
      const jobs = await api(`actions/runs/${run.id}/jobs?per_page=100`);
      for (const job of jobs.jobs ?? []) {
        const t = new Date(job.completed_at ?? job.started_at ?? job.created_at ?? 0).getTime();
        if (t > latest) latest = t;
      }
    } catch { /* keep the run-level timestamp */ }
    return latest;
  }
  // The per-candidate claim tag is the durable record of which controller
  // run owns a candidate (written by schema-admission's claim step). The
  // director only reads the owner identity from it; claim integrity is
  // verified by the claim's own consumers, never by this reader.
  async function readClaimOwner(sha) {
    const tag = claimTagPrefix + sha;
    const refResponse = await request(`https://api.github.com/repos/${repository}/git/ref/tags/${tag}`, {
      headers, redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    if (refResponse.status === 404) return null;
    if (!refResponse.ok) throw Error(`RELEASE_GITHUB_HTTP_${refResponse.status}`);
    const ref = await refResponse.json();
    if (!/^[a-f0-9]{40}$/.test(ref?.object?.sha || '')) throw Error('RELEASE_CLAIM_REFERENCE_INVALID');
    const tagResponse = await request(`https://api.github.com/repos/${repository}/git/tags/${ref.object.sha}`, {
      headers, redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    if (!tagResponse.ok) throw Error(`RELEASE_GITHUB_HTTP_${tagResponse.status}`);
    const body = await tagResponse.json();
    const match = body?.message?.match(claimMessagePattern);
    if (!match) throw Error('RELEASE_CLAIM_TAG_INVALID');
    return { runId: Number(match[1] ?? match[2]), creationAttempt: match[3] ? Number(match[3]) : null };
  }
  // Sync the named quarantine register
  // (scripts/gcp/release-quarantine.json, the same file candidate
  // selection reads) with this pass's verdicts: register the
  // candidate's fresh reds, and RETIRE every standing entry whose
  // job the candidate's CI run proves green (quarantineRetirements).
  // Until retirement existed, an entry could only ever be added —
  // a red fixed on Monday still stood in the register on Friday,
  // and nothing in the machinery could tell a fixed red from a
  // live one. Retirement is earned by the green verdict on the
  // newest judged run, never assumed: a job still failing, absent
  // from that run, or not completed keeps its entry standing. The
  // sync runs on every pass that judges a candidate — including a
  // pass that finds production already current — so a post-deploy
  // pass is the audit trigger the owner ordered (Dec 30, 2026:
  // "something should automatically be there to audit and fix
  // them once other code is deployed"). The write is best-effort
  // and its outcome is named in the verdict — a failed write never
  // hides: the verdict carries the entries and the retirements
  // either way.
  async function syncQuarantineRegister(entries, ciRunId) {
    const fresh = (entries ?? []).filter(entry => !entry.alreadyRegistered);
    try {
      const path = 'contents/scripts/gcp/release-quarantine.json';
      const current = await api(path);
      const registry = JSON.parse(Buffer.from(String(current?.content ?? '').replace(/\s/g, ''), 'base64').toString('utf8'));
      if (!Array.isArray(registry?.entries)) return { attempted: true, persisted: false, retired: [] };
      let retired = [];
      if (registry.entries.length && Number.isInteger(ciRunId)) {
        try {
          const data = await api(`actions/runs/${ciRunId}/jobs?per_page=100`);
          if (Array.isArray(data?.jobs)) retired = quarantineRetirements(registry.entries, data.jobs);
        } catch { retired = []; }
      }
      const retireIds = new Set(retired.map(item => item.id));
      const standing = registry.entries.filter(entry => !retireIds.has(entry?.id));
      const known = new Set(standing.map(entry => `${entry?.job}\n${entry?.failureSignature}`));
      const adding = fresh.filter(entry => !known.has(`${entry.job}\n${entry.failureSignature}`));
      if (!adding.length && !retired.length) return { attempted: true, persisted: true, retired: [] };
      const records = adding.map(({ alreadyRegistered, ...record }) => record);
      registry.entries = [...standing, ...records];
      const actions = [
        ...(records.length ? [`register ${records.map(record => record.id).join(', ')}`] : []),
        ...(retired.length ? [`retire ${retired.map(item => item.id).join(', ')}`] : []),
      ];
      await api(path, 'PUT', {
        message: `release quarantine: ${actions.join('; ')}`,
        sha: current.sha,
        content: Buffer.from(`${JSON.stringify(registry, null, 2)}\n`, 'utf8').toString('base64'),
      });
      return { attempted: true, persisted: true, retired };
    } catch { return { attempted: true, persisted: false, retired: [] }; }
  }
  const selection = await selectNewestSurfaceCandidate({ token: env.GH_TOKEN, request, quarantine });
  if (!selection) {
    // No commit in the walk window has a completed, judged CI yet.
    // That is a transient state while CI runs (or starves); the next
    // pass re-reads it. Nothing untested is ever dispatched instead.
    return { status: 'no_completed_green_candidate', commit: null, tip, live, deploymentVerified: false, ...selfTestSpread };
  }
  const candidate = selection;
  const pin = candidate.sha;
  // The register sync precedes every return from here on — including
  // the 'current' return below — so the post-deploy pass (production
  // already on the judged build) still audits that build's checks:
  // fresh reds register, and entries the judged run proves green
  // retire, without waiting for a later promotion to notice.
  const quarantineSync = await syncQuarantineRegister([...(candidate.quarantineEntries ?? []), ...(selfTestEntry ? [selfTestEntry] : [])], candidate.ciRunId);
  if (liveApps.every(([, sha]) => sha === pin)) {
    return { status: 'current', commit: pin, tip, live, deploymentVerified: true, quarantineRetired: quarantineSync.retired, ...selfTestSpread };
  }
  // Forward-only, per surface: a promotable surface may land only
  // when its live revision is the candidate itself or one of its
  // ancestors. A service already serving a NEWER revision (deployed
  // from a commit whose CI never completed green, under the former
  // no-CI-gate era) is HELD for this pin and names itself in the
  // verdict; the next candidate at or past that revision carries it
  // forward. Held surfaces never block the others (Dec 30 ruling).
  const heldSurfaces = [...(candidate.held ?? [])];
  const promotedSurfaces = [];
  const satisfiedSurfaces = [];
  for (const surface of candidate.promoted ?? []) {
    const sha = live[surface];
    if (sha === pin) { satisfiedSurfaces.push(surface); continue; }
    if (sha && !await isAncestorOrEqual({ token: env.GH_TOKEN, request, ancestor: sha, descendant: pin })) {
      heldSurfaces.push({ surface, reason: 'live_ahead_of_candidate', liveSha: sha });
      continue;
    }
    promotedSurfaces.push(surface);
  }
  // Direct the red into repair (owner restatement, Dec 30, 2026): the
  // director does not merely register a red — it directs a repair for
  // it. Each directive is a PARIS repair carrying the red item as its
  // subject (what's red: job + failure signature; which commit proved
  // it and which commit introduced it; which surface it holds),
  // filed into the named quarantine register above and carried in this
  // verdict, which is the release line's record the repair loop works
  // from. A red already standing in the register with a fix in motion
  // is reported as already directed — never duplicated.
  const repairs = (candidate.quarantineEntries ?? []).map(entry => ({
    entryId: entry.id,
    queue: 'PARIS',
    state: entry.alreadyRegistered ? 'already_directed' : 'directed',
    subject: { job: entry.job, failureSignature: entry.failureSignature, commit: candidate.sha, provedByRun: candidate.ciRunId, introducedBy: entry.introducedBy },
    surfacesHeld: entry.surfacesHeld,
  }));
  if (selfTestEntry) {
    repairs.push({
      entryId: selfTestEntry.id,
      queue: 'PARIS',
      state: selfTestEntry.alreadyRegistered ? 'already_directed' : 'directed',
      subject: { job: selfTestEntry.job, failureSignature: selfTestEntry.failureSignature, commit: pin, provedByRun: selfTestEntry.provedRedBy.runId, introducedBy: null },
      surfacesHeld: [],
    });
  }
  const admission = {
    ...(selfTestReport ? { selfTest: selfTestReport } : {}),
    surfaces: candidate.surfaces ?? null,
    heldSurfaces,
    promotedSurfaces,
    repairs,
    quarantine: [...(candidate.quarantineEntries ?? []), ...(selfTestEntry ? [selfTestEntry] : [])].map(entry => ({ id: entry.id, area: entry.area, job: entry.job, surfacesHeld: entry.surfacesHeld, introducedBy: entry.introducedBy, alreadyRegistered: entry.alreadyRegistered })),
    quarantinePersisted: quarantineSync.persisted,
    quarantineRetired: quarantineSync.retired,
  };
  // Cancelled-CI heal (owner ruling, Dec 27, 2026, restated Dec 28:
  // anything that is cancelled is automatically rerun — a cancellation
  // is never a terminal state). Candidate selection can only admit a
  // commit whose CI completed fully green, and the superseded-CI
  // pruner retires every unstarted push CI the moment a newer commit
  // lands, so under a landing burst EVERY recent commit's CI can end
  // cancelled: no green candidate exists, the CI-completion handoff
  // never fires, and the train strands behind the last green build
  // with nothing in the machinery whose job it is to notice (Dec 28,
  // 2026: the Invicta replenish tips' CI runs were cancelled in queue
  // at 13:51Z, 14:04Z and 14:27Z and sat un-rerun for over an hour
  // while production stayed on the late-morning build). The heal
  // inspects the tip's own CI through the same judge the release legs
  // use (inspectExactMainCI): a cancelled-only state — no success, no
  // newer failure, nothing in flight — is the absence of a verdict,
  // so the newest cancelled run is re-fired in place; a re-run
  // preserves the exact SHA, a fresh dispatch would not. One re-fire
  // per pass: once the new attempt starts, the state reads in-flight
  // and the pruner preserves started runs, so the heal cannot
  // hot-loop; if the pruner retires the new attempt unstarted again,
  // the next pass re-fires it again. A failed CI is a verdict and is
  // never re-fired here; a tip with no CI at all belongs to the
  // push-less-merge reconciler, not to this heal. A refused re-run
  // returns null and the pass continues exactly as before.
  async function healCancelledTipCi() {
    let state;
    try {
      state = await inspectExactMainCI({ sha: tip, token: env.GH_TOKEN, request });
    } catch { return null; }
    if (state?.reason !== 'LMS_RELEASE_CI_CANCELLED' || !state.cancelledRunId) return null;
    try {
      const rerunResponse = await request(`https://api.github.com/repos/${repository}/actions/runs/${state.cancelledRunId}/rerun`, {
        method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(15000),
      });
      if (!rerunResponse.ok) return null;
    } catch { return null; }
    return { cancelledRunId: state.cancelledRunId };
  }
  // Pending-controller heal. A `pending` controller has zero jobs: the
  // single-slot controller concurrency group is held by the previous
  // controller, and GitHub promotes the pending run only when that
  // predecessor completes. When the predecessor's release is already
  // fully live on every service and nothing in it is still executing,
  // what remains inside it is an acceptance tail queued behind the
  // account's runner backlog — a finished release holding the whole
  // train hostage (controller 52298676142 sat pending behind
  // 52283167284's one queued acceptance job for over ninety minutes on
  // Dec 28, 2026, invisible to the activity-based stall test because
  // the predecessor had been genuinely active earlier). The heal
  // cancels exactly that predecessor; GitHub promotes the pending
  // controller, whose own acceptance legs re-run against its own pin,
  // so no proof is lost for the build that matters. A pending run with
  // no predecessor is orphaned (its promotion was lost): the caller
  // re-dispatches, and the single-slot queue supersedes the orphan.
  // Anything else returns null and the stall test below decides.
  async function healPendingController(activeRun) {
    if (activeRun.status !== 'pending') return null;
    if (now - new Date(activeRun.created_at).getTime() < PENDING_CONTROLLER_BOUND_MS) return null;
    let pendingJobs;
    try {
      pendingJobs = await api(`actions/runs/${activeRun.id}/jobs?per_page=100`);
    } catch { return null; }
    if ((pendingJobs.total_count ?? (pendingJobs.jobs ?? []).length) !== 0) return null;
    const predecessor = dispatches
      .filter(r => r.id !== activeRun.id && activeStates.includes(r.status) &&
        new Date(r.created_at).getTime() < new Date(activeRun.created_at).getTime())
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
    if (!predecessor) return { action: 'orphaned', pendingRunId: activeRun.id };
    if (!liveApps.every(([, sha]) => sha === predecessor.head_sha)) return null;
    let predecessorJobs;
    try {
      predecessorJobs = await api(`actions/runs/${predecessor.id}/jobs?per_page=100`);
    } catch { return null; }
    const predList = predecessorJobs.jobs ?? [];
    if (predList.some(j => j.status === 'in_progress')) return null;
    if (!predList.some(j => ['queued', 'waiting', 'pending', 'requested'].includes(j.status))) return null;
    try {
      const cancelResponse = await request(`https://api.github.com/repos/${repository}/actions/runs/${predecessor.id}/cancel`, {
        method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(15000),
      });
      if (!cancelResponse.ok) return null;
    } catch { return null; }
    return { action: 'cancelled_predecessor', pendingRunId: activeRun.id,
      cancelledRunId: predecessor.id, cancelledSha: predecessor.head_sha };
  }
  const claim = await readClaimOwner(pin);
  if (claim) {
    const owner = await api(`actions/runs/${claim.runId}`);
    if (owner && activeStates.includes(owner.status)) {
      const heal = await healPendingController(owner);
      if (heal?.action === 'cancelled_predecessor') {
        return { status: 'controller_unblocked', commit: pin, tip, live, controllerRunId: heal.pendingRunId,
          cancelledRunId: heal.cancelledRunId, cancelledSha: heal.cancelledSha, deploymentVerified: false };
      }
      if (now - await lastActivity(owner) >= STALL_WINDOW_MS) {
        return { status: 'controller_stalled', commit: pin, tip, live, controllerRunId: owner.id,
          deploymentVerified: false };
      }
      return { status: 'release_active', commit: pin, tip, live, controllerRunId: owner.id, deploymentVerified: false };
    }
    if (owner?.status === 'completed' && owner.conclusion === 'success') {
      // The candidate's one owning release completed. A per-SHA claim is
      // one-shot by design (a second dispatch is refused RELEASE_NOT_OWNER),
      // so the director never re-fires a claimed candidate; services still
      // behind are carried by the next green candidate, whose controller
      // deploys every leg to its own pinned SHA.
      const lagging = liveApps.filter(([, sha]) => sha !== pin).map(([app]) => app);
      return { status: 'deployed_unverified', commit: pin, tip, live, controllerRunId: owner.id,
        lagging, ...admission, deploymentVerified: false };
    }
    if (owner?.status === 'completed') {
      // The candidate's only owning attempt failed or was cancelled.
      // Re-dispatching the same SHA can only be refused by its claim, so
      // the director names the burned candidate loudly (the repair loop
      // files it) and waits for the next green candidate to carry
      // production forward.
      return { status: 'candidate_failed', commit: pin, tip, live, controllerRunId: owner.id,
        lastConclusion: owner.conclusion, ...admission, deploymentVerified: false };
    }
  }
  const activeAny = dispatches.find(r => activeStates.includes(r.status));
  if (activeAny) {
    const heal = await healPendingController(activeAny);
    if (heal?.action === 'cancelled_predecessor') {
      return { status: 'controller_unblocked', commit: pin, tip, live, controllerRunId: heal.pendingRunId,
        cancelledRunId: heal.cancelledRunId, cancelledSha: heal.cancelledSha, deploymentVerified: false };
    }
    // An orphaned pending controller (no predecessor holds its slot and
    // no claim names it) is re-materialized by the dispatch below: the
    // fresh dispatch supersedes it in the single-slot queue, and
    // schema-admission's claim still guarantees exactly one owner.
    if (heal?.action !== 'orphaned') {
      // A controller for another candidate owns the serialized train. The
      // completion of that run re-invokes this director (workflow_run), which
      // then dispatches for the candidate; dispatching now would only churn
      // the single-slot controller queue. But a controller that has stopped
      // updating is wedged, not busy — name it as a defect (the run fails)
      // rather than deferring to it forever.
      if (now - await lastActivity(activeAny) >= STALL_WINDOW_MS) {
        return { status: 'controller_stalled', commit: pin, tip, live, controllerRunId: activeAny.id,
          controllerSha: activeAny.head_sha, deploymentVerified: false };
      }
      return { status: 'controller_busy', commit: pin, tip, live, controllerRunId: activeAny.id,
        controllerSha: activeAny.head_sha, deploymentVerified: false };
    }
  }
  // No claim exists for the candidate and no controller is active. A
  // controller that completed (failed or cancelled) moments ago — for any
  // candidate, e.g. a pre-admission identity failure by a candidate whose
  // checkout predates the pinned-admission machinery — must not be
  // re-fired in a hot loop; the settle window damps the retry until the
  // state changes (a newer green candidate, a landed fix).
  const lastCompleted = dispatches.filter(r => r.status === 'completed')
    .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))[0];
  if (lastCompleted && ['failure', 'cancelled'].includes(lastCompleted.conclusion) &&
      now - new Date(lastCompleted.updated_at).getTime() < SETTLE_WINDOW_MS) {
    return { status: 'refire_backoff', commit: pin, tip, live, controllerRunId: lastCompleted.id,
      lastConclusion: lastCompleted.conclusion, deploymentVerified: false, ...selfTestSpread };
  }
  if (!promotedSurfaces.length) {
    if (!(candidate.promoted ?? []).length) {
      // The accepted build has NO green surface: every surface is red
      // in its own checks or unevidenced. The build is still accepted
      // (owner restatement, Dec 30, 2026) — nothing deploys from it,
      // every surface holds at its last good build, and a repair is
      // directed for every red (admission.repairs). The run fails so
      // the state is loud in the Actions record, exactly like a burned
      // candidate; the train moves on the first build whose fix lands.
      return { status: 'accepted_no_green_surfaces', commit: pin, tip, live, ...admission,
        deploymentVerified: false };
    }
    // Every promotable surface already serves the pin, or is held
    // ahead of it: dispatching would deploy nothing. Name the state —
    // the held surfaces are carried by the next candidate whose CI is
    // green for them (or, for a live-ahead surface, at or past its
    // revision).
    const ahead = heldSurfaces.find(hold => hold.reason === 'live_ahead_of_candidate');
    if (ahead && !satisfiedSurfaces.length) {
      return { status: 'live_ahead_of_candidate', commit: pin, tip, live, ...admission,
        app: ahead.surface, liveSha: ahead.liveSha, deploymentVerified: false };
    }
    return { status: 'deployed_unverified', commit: pin, tip, live, ...admission,
      lagging: heldSurfaces.map(hold => hold.surface), deploymentVerified: false };
  }
  const inputs = { requested_sha: pin };
  const heldNames = heldSurfaces.map(hold => hold.surface);
  if (heldNames.length) inputs.held_surfaces = heldNames.join(',');
  await api(`actions/workflows/${releaseWorkflow}/dispatches`, 'POST', { ref: 'main', inputs });
  return { status: 'dispatched', commit: pin, tip, live, ...admission,
    ci: candidate.fullyGreen
      ? { runId: candidate.ciRunId, status: 'completed', conclusion: 'success' }
      : { runId: candidate.ciRunId, status: 'completed', conclusion: 'failure', surfaceAdmission: true },
    deploymentVerified: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (!process.argv.includes('--direct')) throw Error('RELEASE_DIRECTOR_MODE_REQUIRED');
    const result = await directRelease({ env: process.env });
    console.log(JSON.stringify(result));
    // A stuck train must be loud, not silent: a wedged controller holding
    // the train, or the newest green candidate's only owning release
    // burned, fails this run so the state is visible in the Actions
    // record (and filed to the repair loop) instead of passing as a
    // green no-op forever.
    if (result.status === 'candidate_failed' || result.status === 'controller_stalled' || result.status === 'accepted_no_green_surfaces') process.exitCode = 1;
  } catch (error) {
    console.error(JSON.stringify({ error: /^RELEASE_[A-Z0-9_]+$/.test(error?.message || '') ? error.message : 'RELEASE_DIRECTOR_FAILED' }));
    process.exitCode = 1;
  }
}
