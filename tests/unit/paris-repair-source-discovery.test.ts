import { beforeEach, afterEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  actions: [] as Record<string, unknown>[],
  prompts: [] as any[],
  files: {} as Record<string, string>,
  writes: [] as string[],
  sha: 'a'.repeat(40),
  denyReads: false,
  corruptReadback: false,
  movedBranch: false,
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/secrets', () => ({ hydrateProcessEnv: async () => {} }));
vi.mock('@/lib/devstudio/github-token', () => ({ getGitHubHeaders: async () => ({ Authorization: 'Bearer test-only' }), getGitHubToken: async () => 'fixture-token', verifyGitHubBranchAuthority: async () => {}, githubApiErrorMessage: (status: number) => `GitHub diagnostic ${status}` }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({from:()=>{const q:any={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:{role:'admin'},error:null})};return q;}}) }));
vi.mock('@/lib/ai/paid-inference-gateway', () => ({
  paidArtifactFingerprint: () => 'test-fingerprint',
  reservePaidInference: vi.fn(),
  executePaidInference: async ({ dispatch }: any) => ({ decision: 'approved', value: await dispatch() }),
  usageFromChatResult: (value: any) => {
    const usage = value?.usage;
    if (!usage) return null;
    const inputUnits = Number(usage.promptTokens);
    const outputUnits = Number(usage.completionTokens);
    if (!Number.isFinite(inputUnits) || !Number.isFinite(outputUnits)) return null;
    return {
      provider: typeof value?.provider === 'string' ? value.provider : null,
      model: typeof value?.model === 'string' ? value.model : null,
      inputUnits, outputUnits,
    };
  },
  recordProviderUsage: async () => false,
}));
vi.mock('@/lib/ai/ai-service', () => ({ aiChat: async (options: any) => {
  h.prompts.push(options);
  return { content: JSON.stringify(h.actions.shift() ?? { type: 'complete', summary: 'No further changes.' }), provider: 'openai' };
} }));

import { stageParisCodeRepair } from '@/lib/devstudio/paris-code-engineer';

beforeEach(() => {
  h.actions = []; h.prompts = []; h.writes = []; h.sha = 'a'.repeat(40); h.denyReads = false;
  h.corruptReadback = false; h.movedBranch = false;
  h.files = { 'lib/example.ts': 'export const retries = 0;\n' };
  vi.stubEnv('AI_PROVIDER', 'openai');
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    if (url.pathname.includes('/git/ref/heads/main')) return Response.json({ object: { sha: 'a'.repeat(40) } });
    if (url.pathname.includes('/git/ref/heads/')) return Response.json({ object: { sha: h.movedBranch && h.writes.length ? 'd'.repeat(40) : h.sha } });
    if (url.pathname.endsWith('/git/refs')) return Response.json({ ref: 'refs/heads/studio/task' }, { status: 201 });
    if (url.pathname === '/search/code') return Response.json({ message: 'API rate limit exceeded' }, { status: 429 });
    const path = decodeURIComponent(url.pathname.split('/contents/')[1] ?? '');
    if (init.method === 'PUT') {
      const body = JSON.parse(String(init.body));
      h.files[path] = Buffer.from(body.content, 'base64').toString('utf8');
      h.writes.push(path); h.sha = h.writes.length === 1 ? 'b'.repeat(40) : 'c'.repeat(40);
      return Response.json({ content: { sha: 'e'.repeat(40) }, commit: { sha: h.sha } });
    }
    if (h.denyReads) return Response.json({ message: 'Forbidden' }, { status: 403 });
    if (!path) return Response.json([
      { path: 'lib', type: 'dir' }, { path: '.env.production', type: 'file' }, { path: '.github', type: 'dir' },
    ]);
    if (path === 'lib') return Response.json([
      { path: 'lib/example.ts', type: 'file' }, { path: 'lib/.env.local', type: 'file' },
    ]);
    if (!(path in h.files)) return Response.json({ message: 'Not Found' }, { status: 404 });
    const content = h.corruptReadback && /^[a-f0-9]{40}$/.test(url.searchParams.get('ref') ?? '')
      ? 'different committed bytes' : h.files[path];
    return Response.json({ type: 'file', sha: 'e'.repeat(40), content: Buffer.from(content).toString('base64') });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const patch = [
  { type: 'replace', path: 'lib/example.ts', old: 'retries = 0', replacement: 'retries = 1' },
  { type: 'create', path: 'tests/unit/example-regression.test.ts', content: "import { it, expect } from 'vitest';\nimport { retries } from '../../lib/example';\nit('allows the authorized retry', () => expect(retries).toBe(1));\n" },
  { type: 'complete', summary: 'Candidate requires independent validation.' },
];

it('recovers a rejected read and discovers allowed source when GitHub code search is rate limited', async () => {
  h.actions = [
    { type: 'read', path: 'AGENTS.md' },
    { type: 'search', query: 'retry' },
    { type: 'list', path: '' },
    { type: 'list', path: 'lib' },
    ...patch,
  ];
  const response = await stageParisCodeRepair('Fix the known retry defect', 'repair', 'owner');
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ status: 'running', changed_files: ['lib/example.ts', 'tests/unit/example-regression.test.ts'], release: { verifiedLive: false } });
  expect(h.writes).toEqual(['lib/example.ts', 'tests/unit/example-regression.test.ts']);
  const observations = h.prompts.flatMap(prompt => JSON.parse(prompt.messages[1].content).observations);
  expect(observations.some((entry: string) => entry.includes('READ_REJECTED'))).toBe(true);
  const lists = observations.filter((entry: string) => entry.startsWith('LIST ')).join('\n');
  expect(lists).toContain('lib/example.ts');
  expect(lists).not.toContain('.env.production');
  expect(lists).not.toContain('lib/.env.local');
});

it('does not weaken protected writes or retry a GitHub permission failure as a missing file', async () => {
  h.actions = [{ type: 'create', path: '.github/workflows/paris-code-repair.yml', content: 'unsafe' }];
  const refused = await stageParisCodeRepair('Fix the known retry defect', 'repair', 'owner');
  expect(refused.status).toBe(422);
  // The refusal stands and nothing is written. The planner then completes
  // with zero writes twice (the mock's default), so the settle is the
  // named zero-write completion code with the planner's summary, not the
  // generic no-verifiable-change string (2026-12-13 contract).
  expect(await refused.json()).toMatchObject({ changed_files: [], error: 'PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE: No further changes.', observations: expect.arrayContaining([expect.stringContaining('EDIT REFUSED .github/workflows/paris-code-repair.yml')]) });
  expect(h.writes).toEqual([]);
  h.actions = [{ type: 'read', path: 'lib/example.ts' }, ...patch]; h.denyReads = true;
  expect((await stageParisCodeRepair('Fix the known retry defect', 'repair', 'owner')).status).toBe(500);
  expect(h.writes).toEqual([]);
});

it('will not hand off a patch without a regression test', async () => {
  h.actions = [patch[0], patch[2]];
  const response = await stageParisCodeRepair('Fix the known retry defect', 'repair', 'owner');
  expect(response.status).toBe(422);
  expect(await response.json()).toMatchObject({ error: expect.stringContaining('regression test') });
});

it.each(['corruptReadback', 'movedBranch'] as const)('does not count or hand off a GitHub PUT when %s invalidates its receipt', async failure => {
  h[failure] = true;
  h.actions = [...patch];
  const response = await stageParisCodeRepair('Fix the known retry defect', 'repair', 'owner');
  expect(response.status).toBe(500);
  expect(await response.json()).toMatchObject({ error: 'PARIS_SOURCE_WRITE_READBACK_MISMATCH', changed_files: [], commits: [] });
  expect(h.writes).toEqual(['lib/example.ts']);
  expect(h.prompts).toHaveLength(1);
});

it.each(['.env', 'apps/admin/.env.production', 'deploy/service.pem'])(
  'keeps secret files protected: %s', async path => {
    h.actions = [{ type: 'create', path, content: 'export const bypass = true;' }];
    const refused = await stageParisCodeRepair('Repair an application workflow', 'repair', 'owner');
    expect(refused.status).toBe(422);
    // Same settle contract as the workflow-path case above: refusal
    // recorded, zero writes, named zero-write completion code.
    expect(await refused.json()).toMatchObject({ changed_files: [], error: 'PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE: No further changes.', observations: expect.arrayContaining([expect.stringContaining(`EDIT REFUSED ${path}`)]) });
    expect(h.writes).toEqual([]);
  },
);


it('recovers a genuine missing-file read while retaining HTTP status classification', async () => {
  h.actions = [{ type: 'read', path: 'lib/missing.ts' }, ...patch];
  const response = await stageParisCodeRepair('Fix the known retry defect', 'repair', 'owner');
  expect(response.status).toBe(200);
  expect(h.writes).toEqual(['lib/example.ts', 'tests/unit/example-regression.test.ts']);
});

it('returns real allowed roots after a deeply guessed task-branch path is rejected', async () => {
  h.actions = [
    { type: 'read', path: 'apps/course-builder/studio/08c1ab64-task/visual_assignment.ts' },
    ...patch,
  ];
  const response = await stageParisCodeRepair('Repair the confirmed visual assignment defect', 'repair', 'owner');
  expect(response.status).toBe(200);
  const observations = h.prompts.flatMap(prompt => JSON.parse(prompt.messages[1].content).observations);
  const feedback = observations.find((entry: string) => entry.startsWith('READ_REJECTED'));
  expect(feedback).toContain('LIST /:');
  expect(feedback).toContain('"path":"lib"');
  expect(feedback).not.toContain('.env.production');
  expect(h.writes).toEqual(['lib/example.ts', 'tests/unit/example-regression.test.ts']);
});

