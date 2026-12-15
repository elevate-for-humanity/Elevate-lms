import { beforeEach, afterEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  actions: [] as Record<string, unknown>[],
  prompts: [] as any[],
  files: {} as Record<string, string>,
  baseFiles: {} as Record<string, string>,
  writes: [] as string[],
  sha: 'a'.repeat(40),
  baseSha: 'a'.repeat(40),
  denyReads: false,
  afterInference: null as null | (() => void),
  afterCommitRead: null as null | (() => void),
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
}));
vi.mock('@/lib/ai/ai-service', () => ({ aiChat: async (options: any) => {
  h.prompts.push(options);
  h.afterInference?.();
  return { content: JSON.stringify(h.actions.shift() ?? { type: 'complete', summary: 'No further changes.' }), provider: 'openai' };
} }));

import { stageParisCodeRepair } from '@/lib/devstudio/paris-code-engineer';

beforeEach(() => {
  h.actions = []; h.prompts = []; h.writes = []; h.sha = 'a'.repeat(40); h.denyReads = false;
  h.afterInference = null; h.afterCommitRead = null;
  h.baseFiles = { 'lib/example.ts': 'export const retries = 0;\n' };
  h.files = { ...h.baseFiles };
  vi.stubEnv('AI_PROVIDER', 'openai');
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    if (url.pathname.includes('/git/ref/heads/main')) return Response.json({ object: { sha: 'a'.repeat(40) } });
    if (url.pathname.includes('/git/ref/heads/')) {
      if(h.writes.length)h.afterCommitRead?.();
      return Response.json({ object: { sha: h.sha } });
    }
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
      { path: 'lib/example.ts', type: 'file' }, { path: 'lib/secrets.ts', type: 'file' },
    ]);
    // Reads at the immutable base ref see only what existed at the base:
    // a file created on the task branch is absent there. The repair engine
    // relies on this to prove a checkpoint's regression test is genuinely
    // new, so the mock must model GitHub's ref semantics faithfully.
    if (url.searchParams.get('ref') === h.baseSha) {
      if (!(path in h.baseFiles)) return Response.json({ message: 'Not Found' }, { status: 404 });
      return Response.json({ type: 'file', sha: 'e'.repeat(40), content: Buffer.from(h.baseFiles[path]).toString('base64') });
    }
    if (!(path in h.files)) return Response.json({ message: 'Not Found' }, { status: 404 });
    return Response.json({ type: 'file', sha: 'e'.repeat(40), content: Buffer.from(h.files[path]).toString('base64') });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const patch = [
  { type: 'replace', path: 'lib/example.ts', old: 'retries = 0', replacement: 'retries = 1' },
  { type: 'create', path: 'tests/unit/example-regression.test.ts', content: "import { it, expect } from 'vitest';\nimport { retries } from '../../lib/example';\nit('allows the authorized retry', () => expect(retries).toBe(1));\n" },
  { type: 'complete', summary: 'Candidate requires independent validation.' },
];

it('rechecks current authority after inference before executing the proposed GitHub write',async()=>{
  let allowed=true;
  const authorize=vi.fn(async()=>{if(!allowed)throw Error('PARIS_ADMISSION_NOT_AUTHORIZED');});
  let checkpoint: import('@/lib/devstudio/paris-code-engineer').ParisRepairCheckpoint | undefined;
  const save=async(state:NonNullable<typeof checkpoint>)=>{checkpoint=structuredClone(state);};
  h.actions=[{type:'read',path:'lib/example.ts'},patch[0]];
  await stageParisCodeRepair('Fix retry','repair','owner',{authorize,save});
  h.afterInference=()=>{allowed=false;};
  const result=await stageParisCodeRepair('Fix retry','repair','owner',{authorize,checkpoint,save});
  expect(result.status).toBe(500);expect(await result.json()).toMatchObject({error:'PARIS_ADMISSION_NOT_AUTHORIZED'});
  expect(h.writes).toEqual([]);expect(h.files['lib/example.ts']).toBe(h.baseFiles['lib/example.ts']);
  expect(checkpoint).toMatchObject({writes:0,nextTurn:2,changedFiles:[],commits:[]});
  await expect(stageParisCodeRepair('Fix retry','repair','owner',{authorize,checkpoint,save})).rejects.toThrow('PARIS_ADMISSION_NOT_AUTHORIZED');
  expect(h.prompts).toHaveLength(2);
});

it('saves the actual committed checkpoint when authority is revoked after GitHub readback',async()=>{
  let allowed=true;
  const authorize=async()=>{if(!allowed)throw Error('PARIS_ADMISSION_NOT_AUTHORIZED');};
  let checkpoint: import('@/lib/devstudio/paris-code-engineer').ParisRepairCheckpoint | undefined;
  const save=vi.fn(async state=>{checkpoint=structuredClone(state);});
  h.actions=[{type:'read',path:'lib/example.ts'},patch[0]];
  await stageParisCodeRepair('Fix retry','repair','owner',{authorize,save});
  h.afterCommitRead=()=>{allowed=false;};
  const result=await stageParisCodeRepair('Fix retry','repair','owner',{authorize,checkpoint,save});
  expect(result.status).toBe(202);expect(allowed).toBe(false);
  expect(checkpoint).toMatchObject({writes:1,nextTurn:2,headSha:'b'.repeat(40),commits:['b'.repeat(40)],changedFiles:['lib/example.ts']});
  expect(h.writes).toEqual(['lib/example.ts']);
  await expect(stageParisCodeRepair('Fix retry','repair','owner',{authorize,checkpoint,save})).rejects.toThrow('PARIS_ADMISSION_NOT_AUTHORIZED');
  expect(h.prompts).toHaveLength(2);expect(h.writes).toHaveLength(1);
});

it('applies an inherited rejected anchor only after the current branch now contains its unique span', async () => {
  const {replaceActionKey,barredEditsForAdmittedRebase}=await import('../../lib/devstudio/paris-edit-recovery.mjs');
  const action=patch[0];
  const key=replaceActionKey(action);
  const history=[{event:'unmodified-planner-generation-rebased',attempt:2,
    checkpoint:{baseSha:'d'.repeat(40),writes:0,changedFiles:[],commits:[],editHistory:[key,key]}}];
  const getRebasedBarredEdits=vi.fn(baseSha=>barredEditsForAdmittedRebase(history,2,baseSha));
  let checkpoint: import('@/lib/devstudio/paris-code-engineer').ParisRepairCheckpoint | undefined;
  const save=async (value: NonNullable<typeof checkpoint>)=>{checkpoint=structuredClone(value);};
  h.actions=[{type:'read',path:'lib/example.ts'},action];
  await stageParisCodeRepair('Fix retry','repair','owner',{getRebasedBarredEdits,save});
  expect(getRebasedBarredEdits).toHaveBeenCalledExactlyOnceWith(h.baseSha);
  expect(checkpoint?.barredEdits?.entries[0]).toMatchObject({key,recheckSource:true});
  await stageParisCodeRepair('Fix retry','repair','owner',{checkpoint,save});
  expect(h.writes).toEqual(['lib/example.ts']);
  expect(h.files['lib/example.ts']).toBe('export const retries = 1;\n');
  expect(checkpoint?.barredEdits?.entries).toEqual([]);
});

it('advances one durable turn per request and resumes the same branch through validation handoff', async () => {
  h.actions = [{type:'read',path:'lib/example.ts'}, ...patch];
  let checkpoint: import('@/lib/devstudio/paris-code-engineer').ParisRepairCheckpoint | undefined;
  const save=vi.fn(async state=>{checkpoint=structuredClone(state);});
  for(let turn=0;turn<3;turn++){
    const response=await stageParisCodeRepair('Fix retry','repair','owner',{checkpoint,save});
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({pending:true,turn:turn+1});
    expect(h.prompts).toHaveLength(turn+1);
  }
  const response=await stageParisCodeRepair('Fix retry','repair','owner',{checkpoint,save});
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({changed_files:['lib/example.ts','tests/unit/example-regression.test.ts'],release:{verifiedLive:false}});
  expect(h.writes).toHaveLength(2);
  expect(vi.mocked(fetch).mock.calls.filter(([u,o])=>String(u).endsWith('/git/refs')&&o?.method==='POST')).toHaveLength(1);
  expect(checkpoint).toMatchObject({nextTurn:4,writes:2,complete:true});
  expect(JSON.stringify(checkpoint)).not.toContain('Bearer');
});
it('refuses a branch changed outside the saved continuation without more inference or writes',async()=>{
  let checkpoint: import('@/lib/devstudio/paris-code-engineer').ParisRepairCheckpoint | undefined;
  h.actions=[{type:'read',path:'lib/example.ts'}];
  await stageParisCodeRepair('Fix retry','repair','owner',{save:async state=>{checkpoint=state;}});
  h.sha='d'.repeat(40);
  await expect(stageParisCodeRepair('Fix retry','repair','owner',{checkpoint,save:async()=>{}})).rejects.toThrow('CHECKPOINT_BRANCH_CHANGED');
  expect(h.prompts).toHaveLength(1);expect(h.writes).toHaveLength(0);
});
it('does not acknowledge an unsaved initial checkpoint or infer after persistence failure',async()=>{
  const response=await stageParisCodeRepair('Fix retry','repair','owner',{save:async()=>{throw Error('storage unavailable');}});
  expect(response.status).toBe(500);expect(h.prompts).toHaveLength(0);expect(h.writes).toHaveLength(0);
});
it('requires a new regression even when a continued planner declares completion',async()=>{
  h.actions=[patch[0],patch[2]];
  let checkpoint: import('@/lib/devstudio/paris-code-engineer').ParisRepairCheckpoint | undefined;
  const save=async(state: import('@/lib/devstudio/paris-code-engineer').ParisRepairCheckpoint)=>{checkpoint=state;};
  expect((await stageParisCodeRepair('Fix retry','repair','owner',{checkpoint,save})).status).toBe(202);
  expect((await stageParisCodeRepair('Fix retry','repair','owner',{checkpoint,save})).status).toBe(422);
});

it('grants one corrective turn after a zero-write completion, then accepts the repair the planner commits', async () => {
  h.actions = [
    { type: 'complete', summary: 'Everything already looks correct.' },
    ...patch,
  ];
  let checkpoint: import('@/lib/devstudio/paris-code-engineer').ParisRepairCheckpoint | undefined;
  const save = async (state: import('@/lib/devstudio/paris-code-engineer').ParisRepairCheckpoint) => { checkpoint = structuredClone(state); };
  // The zero-write completion does not settle: the repair stays pending
  // with the corrective turn recorded in the checkpoint.
  const first = await stageParisCodeRepair('Fix retry', 'repair', 'owner', { checkpoint, save });
  expect(first.status).toBe(202);
  expect(await first.json()).toMatchObject({ pending: true, turn: 1 });
  expect(checkpoint).toMatchObject({ writes: 0, complete: false, zeroWriteCorrectionUsed: true });
  expect(h.writes).toEqual([]);
  // The next turn runs the replace; its prompt carries the corrective
  // observation telling the planner no change has been recorded.
  const second = await stageParisCodeRepair('Fix retry', 'repair', 'owner', { checkpoint, save });
  expect(second.status).toBe(202);
  expect(JSON.stringify(h.prompts[1])).toContain('no repository change has been recorded');
  const third = await stageParisCodeRepair('Fix retry', 'repair', 'owner', { checkpoint, save });
  expect(third.status).toBe(202);
  const fourth = await stageParisCodeRepair('Fix retry', 'repair', 'owner', { checkpoint, save });
  expect(fourth.status).toBe(200);
  expect(await fourth.json()).toMatchObject({ changed_files: ['lib/example.ts', 'tests/unit/example-regression.test.ts'] });
  expect(h.writes).toHaveLength(2);
});

it('settles a repeated zero-write completion under the named code with the planner reason preserved and resumable', async () => {
  h.actions = [
    { type: 'complete', summary: 'First pass: nothing to change.' },
    { type: 'complete', summary: 'Inspected the source again: the retry behaviour is already correct, so no change is needed.' },
  ];
  let checkpoint: import('@/lib/devstudio/paris-code-engineer').ParisRepairCheckpoint | undefined;
  const save = async (state: import('@/lib/devstudio/paris-code-engineer').ParisRepairCheckpoint) => { checkpoint = structuredClone(state); };
  const first = await stageParisCodeRepair('Fix retry', 'repair', 'owner', { checkpoint, save });
  expect(first.status).toBe(202);
  const second = await stageParisCodeRepair('Fix retry', 'repair', 'owner', { checkpoint, save });
  expect(second.status).toBe(422);
  const body = await second.json();
  expect(body.error).toBe('PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE: Inspected the source again: the retry behaviour is already correct, so no change is needed.');
  // The planner's stated reason survives verbatim; the generic string the
  // old settle substituted for it never appears.
  expect(body.error).not.toContain('Internal engineering finished without a verifiable repository change');
  expect(h.writes).toEqual([]);
  // The settle preserves the immutable zero-write checkpoint shape, and
  // the recorded row — namespaced code plus the planner's reason — is
  // admitted by the zero-write resume class instead of dead-ending the
  // way the generic no-verifiable-change string did.
  expect(checkpoint).toMatchObject({ writes: 0, complete: false, changedFiles: [], commits: [] });
  expect(checkpoint?.headSha).toBe(checkpoint?.baseSha);
  const { canResumeZeroWritePlannerRepair } = await import('../../lib/ai/runtime/code-repair-policy.mjs');
  const repair = {
    status: 'blocked', attempt_count: 1, source_job_id: null, release_sha: null,
    candidate: { kind: 'planner-checkpoint', checkpoint },
    attempt_history: [], error_code: 'PARIS_PATCH_FAILED: ' + body.error, verification: {},
  };
  expect(canResumeZeroWritePlannerRepair(repair, { sha: 'f'.repeat(40), comparisonStatus: 'ahead' })).toBe(true);
});

it('resumes a repair settled under the completed-without-change code and drives it to a validation handoff', async () => {
  h.actions = [
    { type: 'complete', summary: 'First pass: nothing to change.' },
    { type: 'complete', summary: 'Inspected the source again: no change is needed.' },
  ];
  let checkpoint: import('@/lib/devstudio/paris-code-engineer').ParisRepairCheckpoint | undefined;
  const save = async (state: import('@/lib/devstudio/paris-code-engineer').ParisRepairCheckpoint) => { checkpoint = structuredClone(state); };
  expect((await stageParisCodeRepair('Fix retry', 'repair', 'owner', { checkpoint, save })).status).toBe(202);
  const settled = await stageParisCodeRepair('Fix retry', 'repair', 'owner', { checkpoint, save });
  expect(settled.status).toBe(422);
  expect((await settled.json()).error).toContain('PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE');
  // Ownership is intact on the settled checkpoint: if the branch moved
  // outside the saved continuation, the resume refuses before any
  // inference or write, exactly as for any other checkpoint.
  h.sha = 'd'.repeat(40);
  await expect(stageParisCodeRepair('Fix retry', 'repair', 'owner', { checkpoint, save }))
    .rejects.toThrow('PARIS_REPAIR_CHECKPOINT_BRANCH_CHANGED');
  expect(h.writes).toEqual([]);
  h.sha = 'a'.repeat(40);
  // The resumed attempt itself executes: the planner now commits the
  // correction and the regression test, and the repair reaches the
  // validation handoff on the same branch and checkpoint lineage.
  h.actions = [...patch];
  expect((await stageParisCodeRepair('Fix retry', 'repair', 'owner', { checkpoint, save })).status).toBe(202);
  expect((await stageParisCodeRepair('Fix retry', 'repair', 'owner', { checkpoint, save })).status).toBe(202);
  const handoff = await stageParisCodeRepair('Fix retry', 'repair', 'owner', { checkpoint, save });
  expect(handoff.status).toBe(200);
  expect(await handoff.json()).toMatchObject({ changed_files: ['lib/example.ts', 'tests/unit/example-regression.test.ts'], release: { verifiedLive: false } });
  expect(h.writes).toEqual(['lib/example.ts', 'tests/unit/example-regression.test.ts']);
  expect(checkpoint).toMatchObject({ writes: 2, complete: true, zeroWriteCorrectionUsed: true });
});
