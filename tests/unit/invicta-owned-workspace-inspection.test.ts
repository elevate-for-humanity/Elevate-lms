import { describe, expect, it, vi } from 'vitest';
import { inspectCustomerWorkspace, type CustomerScope, type InspectionDependencies } from '@/lib/invicta/customer-workspace-inspection';

function fixture() {
  const scopeA = { workspace_id: 'workspace-a', user_id: 'a', repo: 'alice/invicta-workspace', project_ref: 'a'.repeat(20) };
  const scopeB = { workspace_id: 'workspace-b', user_id: 'b', repo: 'bob/invicta-workspace', project_ref: 'b'.repeat(20) };
  const scopes = { a: scopeA, b: scopeB };
  const calls: { url: string; token: string; method: string }[] = [];
  const deps: InspectionDependencies = {
    credential: vi.fn(async (id, provider) => {
      const scope = scopes[id as keyof typeof scopes];
      if (!scope) throw new Error('not found');
      return { token: id + ':' + provider, externalAccountId: provider === 'github' ? id + '-git' : id + '-org',
        externalAccountLogin: scope.repo.split('/')[0] };
    }),
    fetch: vi.fn(async (url, init) => {
      const request = String(url), token = new Headers(init?.headers).get('Authorization')!;
      calls.push({ url: request, token, method: init?.method ?? 'GET' });
      const id = token.slice('Bearer '.length).split(':')[0] as 'a'|'b';
      const scope = scopes[id];
      if (request === 'https://api.github.com/repos/' + scope.repo) return Response.json({
        full_name: scope.repo, owner: { id: id + '-git', login: scope.repo.split('/')[0] }, default_branch: 'main',
      });
      if (request === 'https://api.github.com/repos/' + scope.repo + '/commits/main') return Response.json({ sha: id.repeat(40) });
      if (request === 'https://api.supabase.com/v1/projects/' + scope.project_ref) return Response.json({
        id: scope.project_ref, organization_id: id + '-org', status: 'ACTIVE_HEALTHY',
      });
      return Response.json({}, { status: 404 });
    }) as typeof fetch,
  };
  return { scopeA, scopeB, deps, calls };
}
describe('Invicta dedicated read-only customer worker', () => {
  it('verifies each real bound resource and immutable commit using only its owner credential', async () => {
    const { scopeA, scopeB, deps, calls } = fixture();
    const [a,b] = await Promise.all([inspectCustomerWorkspace(scopeA,deps),inspectCustomerWorkspace(scopeB,deps)]);
    expect(a).toMatchObject({ repo: scopeA.repo, project_ref: scopeA.project_ref, commit:'a'.repeat(40), read_only:true, model_used:false, code_changed:false });
    expect(b).toMatchObject({ repo: scopeB.repo, project_ref: scopeB.project_ref, commit:'b'.repeat(40) });
    expect(calls).toHaveLength(6);
    expect(calls.every(c => c.method === 'GET')).toBe(true);
    expect(calls.filter(c=>c.token.startsWith('Bearer a:')).every(c=>c.url.includes(scopeA.repo)||c.url.includes(scopeA.project_ref))).toBe(true);
    expect(JSON.stringify([a,b])).not.toContain('Bearer');
  });
  it('rejects a cross-tenant repository before any provider API request', async () => {
    const { scopeA, scopeB, deps, calls } = fixture();
    await expect(inspectCustomerWorkspace({ ...scopeA, repo: scopeB.repo },deps)).rejects.toThrow('INVICTA_REPOSITORY_OWNER_MISMATCH');
    expect(calls).toHaveLength(0);
  });
  it('rejects another tenant project and does not expose its provider body', async () => {
    const { scopeA, scopeB, deps, calls } = fixture();
    await expect(inspectCustomerWorkspace({ ...scopeA, project_ref:scopeB.project_ref },deps)).rejects.toThrow('INVICTA_PROVIDER_READ_FAILED');
    expect(calls.some(c=>c.url.includes('/commits/'))).toBe(false);
  });
  it('rejects unsafe path and unknown resource identity before inference or code mutation', async () => {
    const { scopeA, deps, calls } = fixture();
    await expect(inspectCustomerWorkspace({ ...scopeA, repo: 'alice/..' },deps)).rejects.toThrow('INVICTA_SCOPE_INVALID');
    expect(calls).toHaveLength(0);
  });
});
