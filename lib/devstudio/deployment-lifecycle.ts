import 'server-only';
import { getGitHubTokenCandidates } from './github-token';
import { GOOGLE_DEPLOY_WORKFLOWS, type GoogleDeployTarget } from '@/lib/gcp/dispatch-production-workflow';

/**
 * Dev Studio deployment lifecycle (shell audit S3).
 *
 * A build row used to stop at 'deploying' forever. Now the lifecycle closes:
 * dispatch records the target SHA (main tip at dispatch) and the workflow
 * run; reconciliation polls that run and, once it succeeds, verifies the
 * live service's /api/version serves the target SHA before marking the row
 * 'success' with completed_at + verification evidence. A failed run, or a
 * live version that never reaches the target, marks it 'failed' — never a
 * paper success.
 */
export const SERVICE_ORIGINS: Record<string, string> = {
  admin: 'https://admin.elevateforhumanity.org',
  lms: 'https://app.elevateforhumanity.org',
  marketing: 'https://www.elevateforhumanity.org',
  store: 'https://store.elevateforhumanity.org',
};

const REPOSITORY = 'elevate-for-humanity/Elevate-lms';
export const TERMINAL_DEPLOYMENT_STATUSES = ['success', 'failed', 'completed', 'cancelled'];
/** A deploying row older than this with no live match is failed, not pending forever. */
export const DEPLOYMENT_VERIFY_DEADLINE_MS = 90 * 60 * 1000;

export type DeploymentRow = {
  id: string;
  service: string;
  status: string;
  commit_sha?: string | null;
  target_sha?: string | null;
  workflow_run_id?: number | null;
  started_at?: string | null;
  created_at?: string | null;
};

export type ReconcileDecision =
  | { action: 'wait'; reason: string }
  | { action: 'success'; verification: Record<string, unknown> }
  | { action: 'failed'; verification: Record<string, unknown> };

/** Pure lifecycle decision from observed run + live-version evidence. */
export function decideDeploymentOutcome(input: {
  row: DeploymentRow;
  run: { status: string; conclusion: string | null } | null;
  liveSha: string | null;
  now?: number;
}): ReconcileDecision {
  const target = input.row.target_sha || input.row.commit_sha || null;
  const started = Date.parse(input.row.started_at || input.row.created_at || '');
  const expired =
    Number.isFinite(started) &&
    (input.now ?? Date.now()) - started > DEPLOYMENT_VERIFY_DEADLINE_MS;
  if (input.run?.status === 'completed' && input.run.conclusion !== 'success') {
    return {
      action: 'failed',
      verification: { workflowConclusion: input.run.conclusion, targetSha: target },
    };
  }
  if (target && input.liveSha === target) {
    return {
      action: 'success',
      verification: {
        targetSha: target,
        liveSha: input.liveSha,
        workflowConclusion: input.run?.conclusion ?? null,
        verifiedVia: '/api/version',
      },
    };
  }
  if (expired) {
    return {
      action: 'failed',
      verification: {
        targetSha: target,
        liveSha: input.liveSha,
        workflowConclusion: input.run?.conclusion ?? null,
        reason: 'live version never reached the target SHA before the deadline',
      },
    };
  }
  return {
    action: 'wait',
    reason: input.run ? `workflow ${input.run.status}` : 'awaiting workflow run',
  };
}

async function githubJson(path: string, tokens: string[], request: typeof fetch) {
  for (const token of tokens) {
    const response = await request(`https://api.github.com/repos/${REPOSITORY}${path}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    });
    if (response.ok) return response.json();
    if (![401, 403].includes(response.status)) return null;
  }
  return null;
}

/** Main tip SHA — the target a dispatch from main is deploying. */
export async function currentMainSha(
  dependencies: { request?: typeof fetch; tokens?: () => Promise<string[]> } = {},
): Promise<string | null> {
  try {
    const tokens = await (dependencies.tokens ?? getGitHubTokenCandidates)();
    const ref = await githubJson('/git/ref/heads/main', tokens, dependencies.request ?? fetch);
    const sha = ref?.object?.sha;
    return typeof sha === 'string' && /^[a-f0-9]{40}$/.test(sha) ? sha : null;
  } catch {
    return null;
  }
}

/** Newest workflow run for the service's deploy workflow at/after dispatch. */
export async function latestDeployRun(
  service: string,
  sinceIso: string,
  dependencies: { request?: typeof fetch; tokens?: () => Promise<string[]> } = {},
): Promise<{ id: number; status: string; conclusion: string | null } | null> {
  const workflow = GOOGLE_DEPLOY_WORKFLOWS[service as GoogleDeployTarget];
  if (!workflow) return null;
  try {
    const tokens = await (dependencies.tokens ?? getGitHubTokenCandidates)();
    const data = await githubJson(
      `/actions/workflows/${workflow}/runs?branch=main&per_page=10`,
      tokens,
      dependencies.request ?? fetch,
    );
    const since = Date.parse(sinceIso) - 5 * 60 * 1000;
    const run = (data?.workflow_runs ?? []).find(
      (candidate: any) => Date.parse(candidate.created_at) >= since,
    );
    return run
      ? { id: run.id, status: run.status, conclusion: run.conclusion ?? null }
      : null;
  } catch {
    return null;
  }
}

export async function liveServiceSha(
  service: string,
  request: typeof fetch = fetch,
): Promise<string | null> {
  const origin = SERVICE_ORIGINS[service];
  if (!origin) return null;
  try {
    const response = await request(`${origin}/api/version`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return null;
    const body = await response.json();
    const sha = body?.commitSha || body?.commit || body?.sha;
    return typeof sha === 'string' && /^[a-f0-9]{40}$/.test(sha) ? sha : null;
  } catch {
    return null;
  }
}

/**
 * Reconcile every non-terminal deployment row against its workflow run and
 * the live /api/version. Called from the deployments GET so opening the page
 * (or Refresh) drives rows to a terminal, evidence-backed state.
 */
export async function reconcileDeployments(
  db: any,
  rows: DeploymentRow[],
  dependencies: { request?: typeof fetch; tokens?: () => Promise<string[]> } = {},
): Promise<DeploymentRow[]> {
  const request = dependencies.request ?? fetch;
  // Callers pass the supabase-js `data` of a select, typed as an array, but
  // at runtime supabase-js hands back whatever the fetch layer returned: a
  // non-array body (an intercepting proxy/health payload, a malformed
  // PostgREST response) arrives here verbatim. Degrade to "no deployments"
  // instead of crashing every caller with `rows.filter is not a function`.
  // Null / non-object entries inside an array are dropped the same way.
  const list: DeploymentRow[] = Array.isArray(rows) ? rows : [];
  const open = list.filter(
    (row) => !!row && typeof row === 'object' && !TERMINAL_DEPLOYMENT_STATUSES.includes(row.status),
  );
  for (const row of open) {
    const since = row.started_at || row.created_at || new Date().toISOString();
    const [run, liveSha] = await Promise.all([
      latestDeployRun(row.service, since, dependencies),
      liveServiceSha(row.service, request),
    ]);
    const decision = decideDeploymentOutcome({ row, run, liveSha });
    const now = new Date().toISOString();
    if (decision.action === 'wait') {
      if (run && row.workflow_run_id !== run.id) {
        await db.from('ai_deployments').update({ workflow_run_id: run.id }).eq('id', row.id);
        row.workflow_run_id = run.id;
      }
      continue;
    }
    const update: Record<string, unknown> = {
      status: decision.action,
      completed_at: now,
      verification: decision.verification,
      ...(run ? { workflow_run_id: run.id } : {}),
      ...(decision.action === 'success'
        ? { verified_at: now, commit_sha: row.target_sha || row.commit_sha }
        : {}),
    };
    const { error } = await db.from('ai_deployments').update(update).eq('id', row.id);
    if (!error) Object.assign(row, update);
  }
  return list;
}
