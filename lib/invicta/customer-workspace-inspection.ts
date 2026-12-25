/**
 * A read-only, customer-scoped execution lane. It must never use the platform
 * GitHub installation, shared Studio checkout, or service-role project token.
 * No provider response body, credentials, source files, or project secrets are
 * persisted. Only verified resource identity and immutable commit evidence.
 */
export type CustomerScope = {
  workspace_id: string;
  user_id: string;
  repo: string;
  project_ref: string;
};
export type CustomerCredential = {
  token: string;
  externalAccountId: string;
  externalAccountLogin?: string | null;
};
export type InspectionDependencies = {
  credential(userId: string, provider: 'github' | 'supabase'): Promise<CustomerCredential>;
  fetch: typeof fetch;
};
export const WORKSPACE_INSPECTION_GOAL = 'Verify my workspace (read only)';
export function isWorkspaceInspectionGoal(goal: string): boolean {
  return goal.trim().toLowerCase() === WORKSPACE_INSPECTION_GOAL.toLowerCase();
}
export function assertCustomerScope(scope: CustomerScope) {
  if (!scope.workspace_id || !scope.user_id ||
      !/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(scope.repo) ||
      !/^[a-z0-9]{20}$/.test(scope.project_ref)) {
    throw new Error('INVICTA_SCOPE_INVALID');
  }
  return scope;
}
async function successfulJson(fetcher: typeof fetch, url: string, credential: CustomerCredential, provider: 'github' | 'supabase') {
  if (!credential.token || !credential.externalAccountId) throw new Error('INVICTA_CONNECTION_UNVERIFIED');
  const response = await fetcher(url, {
    method: 'GET', redirect: 'error', cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
    headers: {
      Authorization: `Bearer ${credential.token}`,
      Accept: provider === 'github' ? 'application/vnd.github+json' : 'application/json',
      ...(provider === 'github' ? { 'X-GitHub-Api-Version': '2022-11-28' } : {}),
    },
  });
  if (!response.ok) throw new Error('INVICTA_PROVIDER_READ_FAILED');
  return await response.json();
}
export async function inspectCustomerWorkspace(scope: CustomerScope, deps: InspectionDependencies) {
  const { repo, project_ref: projectRef, user_id: owner } = assertCustomerScope(scope);
  const [github, supabase] = await Promise.all([
    deps.credential(owner, 'github'), deps.credential(owner, 'supabase'),
  ]);
  if (!github.externalAccountLogin ||
      repo.split('/')[0]?.toLowerCase() !== github.externalAccountLogin.toLowerCase()) {
    throw new Error('INVICTA_REPOSITORY_OWNER_MISMATCH');
  }
  const [actualRepo, project] = await Promise.all([
    successfulJson(deps.fetch, `https://api.github.com/repos/${repo}`, github, 'github'),
    successfulJson(deps.fetch, `https://api.supabase.com/v1/projects/${projectRef}`, supabase, 'supabase'),
  ]);
  if (typeof actualRepo?.full_name !== 'string' ||
      actualRepo.full_name.toLowerCase() !== repo.toLowerCase() ||
      String(actualRepo.owner?.id ?? '') !== github.externalAccountId ||
      String(actualRepo.owner?.login ?? '').toLowerCase() !== github.externalAccountLogin.toLowerCase() ||
      typeof actualRepo?.default_branch !== 'string' || !actualRepo.default_branch ||
      actualRepo.archived === true || actualRepo.disabled === true) {
    throw new Error('INVICTA_REPOSITORY_IDENTITY_UNVERIFIED');
  }
  if ((project?.ref ?? project?.id) !== projectRef ||
      project?.organization_id !== supabase.externalAccountId) {
    throw new Error('INVICTA_PROJECT_OWNER_MISMATCH');
  }
  const commit = await successfulJson(deps.fetch,
    `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(actualRepo.default_branch)}`,
    github, 'github');
  if (typeof commit?.sha !== 'string' || !/^[a-f0-9]{40}$/i.test(commit.sha)) {
    throw new Error('INVICTA_COMMIT_UNVERIFIED');
  }
  return {
    operation: 'workspace_identity_readback',
    repo, branch: actualRepo.default_branch, commit: commit.sha.toLowerCase(),
    project_ref: projectRef, project_status: typeof project.status === 'string' ? project.status : 'unknown',
    read_only: true, model_used: false, code_changed: false,
  };
}
