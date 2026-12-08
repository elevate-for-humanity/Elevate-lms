/** A completed read of the configured repository is the evidence used by Studio. */
export function isGitHubRateLimited(response: Response): boolean {
  return response.status === 429 || (response.status === 403 &&
    (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')));
}

export function isPermanentGitHubFailure(code: unknown): boolean {
  return typeof code === 'string' && /^(?:GITHUB_TOKEN_REJECTED|GITHUB_APP_(?:NOT_CONFIGURED|CONFIGURATION_INVALID|PRIVATE_KEY_INVALID|INSTALLATION_MISMATCH|WRITE_PERMISSIONS_REQUIRED|WORKFLOWS_PERMISSION_REQUIRED|REQUEST_HTTP_(?:401|403|404)))$/.test(code);
}

export function repositoryAccess(health?: {
  githubTokenValid?: unknown; githubAuthError?: unknown; probes?: unknown;
} | null): boolean | null {
  const status = (health?.probes as { github?: { status?: string } } | undefined)?.github?.status;
  if (status !== 'completed') return null;
  if (isPermanentGitHubFailure(health?.githubAuthError)) return false;
  if (health?.githubAuthError || typeof health?.githubTokenValid !== 'boolean') return null;
  return health.githubTokenValid;
}
