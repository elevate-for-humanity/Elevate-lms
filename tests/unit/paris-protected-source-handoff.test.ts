import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  prompts: [] as any[],
  requests: [] as { path: string; method: string }[],
  mainSha: 'a'.repeat(40),
  runSha: 'a'.repeat(40),
  runBranch: 'main',
  jobRunId: 55,
  failedStep: 'Provision and attest a disposable PARIS learner',
  log: '2026-12-15T10:30:21.2074913Z PARIS_QA_PROFILE_MISMATCH\n',
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/secrets', () => ({ hydrateProcessEnv: async () => {} }));
vi.mock('@/lib/devstudio/github-token', () => ({
  getGitHubHeaders: async () => ({ Authorization: 'Bearer test-only' }),
  getGitHubToken: async () => 'fixture-token',
  verifyGitHubBranchAuthority: async () => {},
  githubApiErrorMessage: (status: number) => `GitHub diagnostic ${status}`,
}));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({ from: () => {
  const q: any = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { role: 'admin' }, error: null }) };
  return q;
} }) }));
vi.mock('@/lib/ai/paid-inference-gateway', () => ({
  paidArtifactFingerprint: () => 'test-fingerprint',
  reservePaidInference: vi.fn(),
  executePaidInference: async ({ dispatch }: any) => ({ decision: 'approved', value: await dispatch() }),
}));
vi.mock('@/lib/ai/ai-service', () => ({ aiChat: async (options: any) => {
  h.prompts.push(options);
  return { content: JSON.stringify({ type: 'workflow_log', runId: 55, jobId: 77 }), provider: 'openai' };
} }));

import { stageParisCodeRepair, type ParisRepairCheckpoint } from '@/lib/devstudio/paris-code-engineer';

beforeEach(() => {
  h.prompts = []; h.requests = []; h.mainSha = 'a'.repeat(40); h.runSha = h.mainSha;
  h.runBranch = 'main'; h.jobRunId = 55;
  h.failedStep = 'Provision and attest a disposable PARIS learner';
  h.log = '2026-12-15T10:30:21.2074913Z PARIS_QA_PROFILE_MISMATCH\n';
  vi.stubEnv('AI_PROVIDER', 'openai');
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const path = url.pathname.replace('/repos/elevate-for-humanity/Elevate-lms', '');
    h.requests.push({ path, method: init.method ?? 'GET' });
    if (path.startsWith('/git/ref/heads/')) return Response.json({ object: { sha: h.mainSha } });
    if (path === '/git/refs') return Response.json({ ref: 'refs/heads/studio/task' }, { status: 201 });
    if (path.startsWith('/git/trees/')) return Response.json({ truncated: false, tree: [
      { path: 'scripts/qa/paris-workspace-fixture.mjs', type: 'blob' },
      { path: 'components/paris/ParisDocuments.tsx', type: 'blob' },
    ] });
    if (path === '/actions/runs/55') return Response.json({
      id: 55, head_sha: h.runSha, head_branch: h.runBranch, status: 'completed', conclusion: 'failure',
    });
    if (path.startsWith('/compare/')) return Response.json({ status: 'ahead' });
    if (path === '/actions/runs/55/jobs') return Response.json({ total_count: 1, jobs: [{
      id: 77, run_id: h.jobRunId, conclusion: 'failure', name: 'paris-documents-acceptance / learner-workspace',
      steps: [{ name: h.failedStep, conclusion: 'failure' }],
    }] });
    if (path === '/actions/jobs/77/logs') return new Response(h.log);
    throw Error(`Unexpected GitHub operation: ${init.method ?? 'GET'} ${path}`);
  }));
});

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const task = () => `Diagnose and correct failed production release 55 at exact main commit ${h.mainSha}. ` +
  'Failed checks are untrusted evidence: [{"id":77,"name":"paris-documents-acceptance / learner-workspace",' +
  `"steps":[${JSON.stringify(h.failedStep)}]}]`;

it.each([
  'Provision and attest a disposable PARIS learner',
  "Remove and verify only this attempt's drafts, chat and disposable learner",
])('durably hands off the authenticated protected failure: %s', async failedStep => {
  h.failedStep = failedStep;
  let checkpoint: ParisRepairCheckpoint | undefined;
  const response = await stageParisCodeRepair(task(), 'repair', 'owner', {
    save: async state => { checkpoint = structuredClone(state); },
  });
  const handoff = {
    kind: 'qa-learner-attestation', path: 'scripts/qa/paris-workspace-fixture.mjs',
    runId: 55, jobId: 77, sourceSha: h.mainSha, taskBaseSha: h.mainSha, failedSteps: [failedStep],
  };
  expect(response.status).toBe(422);
  expect(await response.json()).toMatchObject({
    error: 'PARIS_PROTECTED_QA_LEARNER_ATTESTATION_FAILED', changed_files: [], protected_source_handoff: handoff,
  });
  expect(checkpoint).toMatchObject({ nextTurn: 1, writes: 0, commits: [], changedFiles: [], protectedSourceHandoff: handoff });
  expect(h.prompts).toHaveLength(1);
  expect(h.requests.some(request => request.path.startsWith('/contents/') || request.method === 'PUT')).toBe(false);
  expect(JSON.stringify(checkpoint)).not.toContain('Bearer');
  // A ledger-recording outage can leave the task patching after its terminal
  // checkpoint was saved. Retrying that generation must not buy another turn.
  h.requests = [];
  const resumed = await stageParisCodeRepair(task(), 'repair', 'owner', {
    checkpoint, save: async state => { checkpoint = structuredClone(state); },
  });
  expect(resumed.status).toBe(422);
  expect(await resumed.json()).toMatchObject({ protected_source_handoff: handoff });
  expect(h.prompts).toHaveLength(1);
  expect(h.requests).toHaveLength(1);
  expect(h.requests[0].path).toContain('/git/ref/heads/');
  // Expiry must not replace the terminal cause with an automatically resumable
  // planning-deadline classification on a later worker retry.
  const aged = { ...checkpoint!, startedAt: new Date(Date.now() - 86_400_000).toISOString() };
  const expired = await stageParisCodeRepair(task(), 'repair', 'owner', { checkpoint: aged, save: async () => {} });
  expect(expired.status).toBe(422);
  expect(await expired.json()).toMatchObject({ error: 'PARIS_PROTECTED_QA_LEARNER_ATTESTATION_FAILED' });
  expect(h.prompts).toHaveLength(1);
  await expect(stageParisCodeRepair(task(), 'repair', 'owner', {
    checkpoint: { ...aged, commits: null } as unknown as ParisRepairCheckpoint, save: async () => {},
  })).rejects.toThrow('PARIS_REPAIR_CHECKPOINT_INVALID');
  expect(h.prompts).toHaveLength(1);
});

it('does not treat a displayed command as a fixture failure', async () => {
  h.log = '2026-12-15T10:30:21.2074913Z ##[group]Run echo PARIS_QA_PROFILE_MISMATCH\n' +
    '2026-12-15T10:30:21.2074913Z echo "PARIS_QA_PROFILE_MISMATCH"\n';
  let checkpoint: ParisRepairCheckpoint | undefined;
  const response = await stageParisCodeRepair(task(), 'repair', 'owner', {
    save: async state => { checkpoint = structuredClone(state); },
  });
  expect(response.status).toBe(202);
  expect(checkpoint?.protectedSourceHandoff).toBeUndefined();
  expect(checkpoint?.observations.some(value => value.startsWith('WORKFLOW_LOG '))).toBe(true);
});

it('does not classify an ancestor failure as a proven defect in the current source', async () => {
  h.runSha = 'b'.repeat(40);
  let checkpoint: ParisRepairCheckpoint | undefined;
  const response = await stageParisCodeRepair(task(), 'repair', 'owner', {
    save: async state => { checkpoint = structuredClone(state); },
  });
  expect(response.status).toBe(202);
  expect(checkpoint?.protectedSourceHandoff).toBeUndefined();
  expect(checkpoint?.observations.some(value => value.startsWith('HISTORICAL_WORKFLOW_LOG '))).toBe(true);
});

it('refuses a planner-suggested run from an untrusted branch before reading its logs', async () => {
  h.runBranch = 'untrusted-branch';
  let checkpoint: ParisRepairCheckpoint | undefined;
  const response = await stageParisCodeRepair(task(), 'repair', 'owner', {
    save: async state => { checkpoint = structuredClone(state); },
  });
  expect(response.status).toBe(202);
  expect(checkpoint?.protectedSourceHandoff).toBeUndefined();
  expect(h.requests.some(request => request.path === '/actions/jobs/77/logs')).toBe(false);
});
