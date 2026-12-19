import { describe, expect, it, vi } from 'vitest';
import { reconcileDeployments } from '@/lib/devstudio/deployment-lifecycle';

// Regression coverage for the main-CI Preflight failure in run 50212310536:
// when a real Supabase client is configured, supabase-js hands the route
// whatever the fetch layer returned for the ai_deployments select. A
// non-array body (health payload from an intercepting layer) used to reach
// reconcileDeployments verbatim and crash with
// "rows.filter is not a function" at deployment-lifecycle.ts:179.
describe('reconcileDeployments input hardening', () => {
  const dbStub = () => ({
    from: vi.fn(() => ({
      update: vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) })),
    })),
  });

  it('degrades a non-array rows payload to an empty list instead of throwing', async () => {
    const db = dbStub();
    const healthShapedBody = { service: 'marketing', healthy: true } as any;
    await expect(reconcileDeployments(db, healthShapedBody)).resolves.toEqual([]);
    expect(db.from).not.toHaveBeenCalled();
  });

  it('degrades null and undefined rows payloads to an empty list', async () => {
    const db = dbStub();
    await expect(reconcileDeployments(db, null as any)).resolves.toEqual([]);
    await expect(reconcileDeployments(db, undefined as any)).resolves.toEqual([]);
    expect(db.from).not.toHaveBeenCalled();
  });

  it('returns terminal rows untouched without probing workflows or live versions', async () => {
    const db = dbStub();
    const request = vi.fn(async () => new Response('{}', { status: 404 }));
    const rows = [
      {
        id: 'dep-1',
        service: 'admin',
        status: 'success',
        commit_sha: 'a'.repeat(40),
        started_at: new Date().toISOString(),
      },
    ] as any;
    await expect(
      reconcileDeployments(db, rows, { request: request as any, tokens: async () => [] }),
    ).resolves.toEqual(rows);
    expect(request).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
  });
});
