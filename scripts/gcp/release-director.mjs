import { pathToFileURL } from 'node:url';

const repository = 'elevate-for-humanity/Elevate-lms';
const releaseWorkflow = 'release-approved-google-web.yml';
const ciWorkflow = 'ci.yml';
const marketingVersionUrl = 'https://www.elevateforhumanity.org/api/version';
const adminVersionUrl = 'https://admin.elevateforhumanity.org/api/version';
const activeStates = ['queued', 'in_progress', 'waiting', 'requested', 'pending'];
// A completed controller attempt settles before its outcome is judged final:
// deploys flip /api/version as revisions take traffic, and a transient
// failure (runner loss, a superseded schema job) must not be re-fired in a
// hot loop. After this window the director re-fires once per pass.
const SETTLE_WINDOW_MS = 30 * 60 * 1000;
// Three completed failed/cancelled attempts at the same tip is a defect for
// the repair loop (PARIS files failed releases), not a state the director
// retries forever. It stops and names the state loudly instead.
const MAX_FAILED_ATTEMPTS = 3;
// A release legitimately runs about an hour (builds plus the acceptance
// tail). A controller that has not updated in twice that is not busy, it is
// wedged; the director names it as a defect instead of deferring forever.
const STALL_WINDOW_MS = 2 * 60 * 60 * 1000;

// The automatic release director (owner regime, Dec 24-26, 2026).
//
// The CI-completion handoff (release-approved-web.mjs) fires the release
// controller for a commit exactly once, at the moment its CI completes. It
// has no memory: a lost handoff, a controller whose deploy phase fails, or
// a tip whose CI is starved behind other work leaves production behind the
// tip until some lane notices and drives a release by hand. This director
// is the standing backstop that closes that gap. On every pass it reads the
// only ground truth that counts — the live /api/version of Marketing and
// Admin against the current main tip — and, when production is behind with
// no controller already carrying the tip, dispatches the SAME release
// controller the handoff and the lanes use. Every gate stays where it
// lives: the hold variable still stops everything, and schema-admission
// (exact-main revision, coalescing, the durable release lock) still
// authorizes each dispatch. The director decides *that* a release is owed;
// the controller still decides *whether* it may run.
//
// Exact-commit CI is not a shipment gate (owner order, Dec 23, 2026), so the
// director does not wait for CI; it records the tip's CI state for
// visibility only.
export async function directRelease({ env, request = fetch, now = Date.now() }) {
  if (env.GOOGLE_RELEASE_HOLD !== 'false') return { status: 'held', deploymentVerified: false };
  if (!env.GH_TOKEN?.trim()) throw Error('RELEASE_WORKFLOW_TOKEN_REQUIRED');
  async function api(path, method = 'GET', body) {
    const response = await request(`https://api.github.com/repos/${repository}/${path}`, {
      method, headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}), redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw Error(`RELEASE_GITHUB_HTTP_${response.status}`);
    return response.status === 204 ? null : response.json();
  }
  async function liveVersion(url) {
    try {
      const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
      if (!response.ok) return null;
      const payload = await response.json();
      return /^[a-f0-9]{40}$/.test(payload?.commitSha || '') ? payload.commitSha : null;
    } catch { return null; }
  }
  const head = await api('git/ref/heads/main');
  const tip = head.object?.sha;
  if (!/^[a-f0-9]{40}$/.test(tip || '')) throw Error('RELEASE_MAIN_TIP_UNVERIFIED');
  const [marketing, admin] = await Promise.all([liveVersion(marketingVersionUrl), liveVersion(adminVersionUrl)]);
  const live = { marketing, admin };
  if (marketing === tip && admin === tip) {
    return { status: 'current', commit: tip, live, deploymentVerified: true };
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
  // Filter to dispatch runs server-side: this workflow's run list is mostly
  // CI-completion callback runs, and an unfiltered page could crowd the one
  // active dispatch (or a past attempt at this tip) out of the window
  // exactly during the landing bursts the director exists for.
  const controllerRuns = await api(`actions/workflows/${releaseWorkflow}/runs?event=workflow_dispatch&per_page=30`);
  const dispatches = (controllerRuns.workflow_runs ?? []).filter(r => r.event === 'workflow_dispatch');
  const activeAny = dispatches.find(r => activeStates.includes(r.status));
  const mine = dispatches.filter(r => r.head_sha === tip);
  const activeMine = mine.find(r => activeStates.includes(r.status));
  if (activeMine) {
    if (now - await lastActivity(activeMine) >= STALL_WINDOW_MS) {
      return { status: 'controller_stalled', commit: tip, live, controllerRunId: activeMine.id,
        controllerSha: activeMine.head_sha, deploymentVerified: false };
    }
    return { status: 'release_active', commit: tip, live, controllerRunId: activeMine.id, deploymentVerified: false };
  }
  const completedMine = mine.filter(r => r.status === 'completed')
    .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
  const failedAttempts = completedMine.filter(r => ['failure', 'cancelled'].includes(r.conclusion)).length;
  if (failedAttempts >= MAX_FAILED_ATTEMPTS) {
    return { status: 'attempts_exhausted', commit: tip, live, failedAttempts,
      controllerRunId: completedMine[0]?.id ?? null, deploymentVerified: false };
  }
  const lastAttempt = completedMine[0];
  if (lastAttempt && now - new Date(lastAttempt.updated_at).getTime() < SETTLE_WINDOW_MS) {
    return { status: lastAttempt.conclusion === 'success' ? 'deployed_unverified' : 'refire_backoff',
      commit: tip, live, controllerRunId: lastAttempt.id,
      lastConclusion: lastAttempt.conclusion, deploymentVerified: false };
  }
  if (activeAny) {
    // A controller for another candidate owns the serialized train. The
    // completion of that run re-invokes this director (workflow_run), which
    // then dispatches for the tip; dispatching now would only churn the
    // single-slot controller queue. But a controller that has stopped
    // updating is wedged, not busy — name it as a defect (the run fails)
    // rather than deferring to it forever.
    if (now - await lastActivity(activeAny) >= STALL_WINDOW_MS) {
      return { status: 'controller_stalled', commit: tip, live, controllerRunId: activeAny.id,
        controllerSha: activeAny.head_sha, deploymentVerified: false };
    }
    return { status: 'controller_busy', commit: tip, live, controllerRunId: activeAny.id,
      controllerSha: activeAny.head_sha, deploymentVerified: false };
  }
  // Informational only: the tip's CI state never gates this dispatch.
  let ci = null;
  try {
    const ciRuns = await api(`actions/workflows/${ciWorkflow}/runs?head_sha=${tip}&event=push&per_page=5`);
    const latest = (ciRuns.workflow_runs ?? []).find(r => r.head_sha === tip);
    if (latest) ci = { runId: latest.id, status: latest.status, conclusion: latest.conclusion };
  } catch { ci = null; }
  await api(`actions/workflows/${releaseWorkflow}/dispatches`, 'POST', { ref: 'main', inputs: { requested_sha: tip } });
  return { status: 'dispatched', commit: tip, live, ci, deploymentVerified: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (!process.argv.includes('--direct')) throw Error('RELEASE_DIRECTOR_MODE_REQUIRED');
    const result = await directRelease({ env: process.env });
    console.log(JSON.stringify(result));
    // A stuck train must be loud, not silent: production behind the tip with
    // the automatic attempts exhausted, or a wedged controller holding the
    // train, fails this run so the state is visible in the Actions record
    // (and filed to the repair loop) instead of passing as a green no-op
    // forever.
    if (result.status === 'attempts_exhausted' || result.status === 'controller_stalled') process.exitCode = 1;
  } catch (error) {
    console.error(JSON.stringify({ error: /^RELEASE_[A-Z0-9_]+$/.test(error?.message || '') ? error.message : 'RELEASE_DIRECTOR_FAILED' }));
    process.exitCode = 1;
  }
}
