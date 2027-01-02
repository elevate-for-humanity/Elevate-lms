// @vitest-environment node
import { test, onTestFinished } from 'vitest';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  prepareCustomerGeneralJob, publishCustomerGeneralJob, assertGeneralPath,
  type GeneralJob,
} from '@/lib/invicta/customer-general-executor';

const uid = (n: number) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');

function fixture(t: unknown) {
  const root = mkdtempSync(join(tmpdir(), 'invicta-general-git-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  function git(dir: string, args: string[], input?: Buffer | string, moreEnv?: Record<string, string>) {
    return execFileSync('git', ['-C', dir, ...args], { input, env: { ...process.env, ...moreEnv }, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  }
  const owners: Record<string, any> = {};
  for (const [name, n] of [['alice', 1], ['bob', 2]] as Array<[string, number]>) {
    const dir = join(root, name); mkdirSync(dir);
    git(dir, ['init', '-b', 'main']); git(dir, ['config', 'user.name', 'Fictional QA']); git(dir, ['config', 'user.email', 'qa@example.invalid']);
    writeFileSync(join(dir, 'README.md'), '# ' + name + ' workspace\n');
    git(dir, ['add', '.']); git(dir, ['commit', '-m', 'synthetic base']);
    const base = git(dir, ['rev-parse', 'HEAD']);
    owners[name] = { name, dir, n, base, ownerId: uid(n), projectRef: name[0].repeat(20), repo: name + '/invicta-workspace' };
  }
  const jobs = new Map<string, any>(), checkpoints = new Map<string, any>();
  const stats = { model: 0, blob: 0, tree: 0, commit: 0, refCreate: 0, calls: [] as Array<{ url: string; method: string; token: string }> };
  let creditOk = true, failModel = false, wrongModel = false, workflowsExist = false, loseRefCreate = false;
  let modelFiles: Array<{ path: string; content: string }> | null = null;
  const ref = (o: any, branch: string) => { try { return git(o.dir, ['rev-parse', '--verify', 'refs/heads/' + branch]); } catch { return null; } };
  const readAt = (o: any, at: string, p: string) => {
    const sha = git(o.dir, ['rev-parse', at + ':' + p]);
    const content = execFileSync('git', ['-C', o.dir, 'cat-file', 'blob', sha]);
    return { type: 'file', path: p, sha, encoding: 'base64', content: content.toString('base64') };
  };
  function makeJob(name: string, extra: Record<string, unknown> = {}): GeneralJob {
    const o = owners[name], runId = uid(50 + o.n);
    const job: GeneralJob = {
      runId, ownerId: o.ownerId,
      scope: { user_id: o.ownerId, workspace_id: uid(100 + o.n), repo: o.repo, project_ref: o.projectRef },
      goal: 'Create a simple one-page website for a sample bakery: a hero section with the bakery name, a short menu list, and a contact section.',
      modelId: 'elevate', intensity: 'standard', creditReceiptId: uid(1000 + o.n), creditCost: 2, state: 'reserved', ...extra,
    } as GeneralJob;
    jobs.set(job.runId, structuredClone(job));
    return job;
  }
  const store = {
    async load(run: string, owner: string) { const j = jobs.get(run); return j?.ownerId === owner && j.state !== 'refunded' ? structuredClone(j) : null; },
    async verifyCredit(job: GeneralJob) { return creditOk && jobs.get(job.runId)?.creditReceiptId === job.creditReceiptId; },
    async beginInference(job: GeneralJob) { const j = jobs.get(job.runId); if (j.state !== 'reserved') return null; j.state = 'planning'; j.dispatchId = uid(3000); return j.dispatchId; },
    async savePlan(job: GeneralJob, c: any) { const j = jobs.get(job.runId); if (j.state !== 'planning') return false; checkpoints.set(job.runId, structuredClone(c)); j.checkpoint = structuredClone(c); j.state = 'planned'; return true; },
    async loadCheckpoint(run: string, owner: string) { const c = checkpoints.get(run); return c?.ownerId === owner ? structuredClone(c) : null; },
    async recordStaged(job: GeneralJob, result: any) { const j = jobs.get(job.runId); if (!['planned', 'staged'].includes(j.state)) return false; j.state = 'staged'; j.result = structuredClone(result); return true; },
    async refund(job: GeneralJob, dispatchId: string | null) {
      const j = jobs.get(job.runId);
      if (!((j.state === 'reserved' && dispatchId === null) || (j.state === 'planning' && dispatchId === j.dispatchId))) return false;
      j.state = 'refunded'; return true;
    },
    async fail(job: GeneralJob, _reason: string) { const j = jobs.get(job.runId); if (!['planning', 'planned'].includes(j.state)) return false; j.state = 'failed'; return true; },
  };
  let treeSeq = 0;
  const deps = {
    store,
    credential: async (id: string) => { const o = Object.values(owners).find((x: any) => x.ownerId === id) as any; return { token: o.repo.split('/')[0] + '-token', externalAccountLogin: o.repo.split('/')[0], externalAccountId: String(o.n) }; },
    verifyWorkspace: async (scope: any) => { const o = Object.values(owners).find((x: any) => x.ownerId === scope.user_id) as any; return { repo: o.repo, project_ref: o.projectRef, commit: ref(o, 'main') }; },
    adapter: async (profile: any) => ({
      provider: profile.provider, model: profile.model, tier: 'cpu' as const, available: async () => true,
      invoke: async (input: any) => {
        stats.model++;
        if (failModel) throw new Error('fictional timeout');
        const prompt = JSON.parse(input.prompt);
        const files = modelFiles ?? [
          { path: 'index.html', content: '<!doctype html>\n<h1>Customer One Bakery</h1>\n<ul><li>Sourdough loaf</li><li>Butter croissant</li></ul>\n<section>Contact us</section>\n' },
          { path: 'README.md', content: String(prompt.context['README.md'] ?? '') + '\nWebsite staged by Invicta.\n' },
        ];
        return { provider: profile.provider, model: wrongModel ? 'wrong-model' : profile.model, content: JSON.stringify({ files }), usage: { promptTokens: 120, completionTokens: 400, totalTokens: 520 } };
      },
    }),
    fetch: async (url: string, init: any = {}) => {
      const u = new URL(url), parts = u.pathname.split('/').filter(Boolean), name = parts[1], o = owners[name];
      const token = (init.headers as Record<string, string>)?.Authorization ?? '';
      stats.calls.push({ url, method: init.method ?? 'GET', token });
      if (!o || token !== 'Bearer ' + name + '-token' || parts[2] !== 'invicta-workspace') return Response.json({}, { status: 403 });
      const p = '/' + parts.slice(3).join('/'), body = init.body ? JSON.parse(init.body) : null;
      if (p === '/') return Response.json({ full_name: o.repo, owner: { id: o.n, login: name }, default_branch: 'main', permissions: { push: true }, private: true, archived: false });
      if (p === '/hooks') return Response.json([]);
      if (p.startsWith('/contents/.github/workflows')) return workflowsExist ? Response.json([{ name: 'ci.yml', path: '.github/workflows/ci.yml', type: 'file' }]) : Response.json({}, { status: 404 });
      if (p.startsWith('/contents/')) {
        const path = decodeURIComponent(p.slice('/contents/'.length));
        try { return Response.json(readAt(o, u.searchParams.get('ref') ?? 'main', path)); } catch { return Response.json({}, { status: 404 }); }
      }
      if (p.startsWith('/git/ref/heads/')) {
        const branch = decodeURIComponent(p.slice('/git/ref/heads/'.length)), head = ref(o, branch);
        if ((init.method ?? 'GET') === 'PATCH') {
          if (!head) return Response.json({}, { status: 404 });
          git(o.dir, ['update-ref', 'refs/heads/' + branch, body.sha, head]);
          return Response.json({ ref: 'refs/heads/' + branch, object: { sha: body.sha, type: 'commit' } });
        }
        return head ? Response.json({ ref: 'refs/heads/' + branch, object: { sha: head, type: 'commit' } }) : Response.json({}, { status: 404 });
      }
      if (p === '/git/refs' && init.method === 'POST') {
        stats.refCreate++;
        const branch = body.ref.slice('refs/heads/'.length);
        if (ref(o, branch)) return Response.json({}, { status: 422 });
        git(o.dir, ['update-ref', body.ref, body.sha, '0'.repeat(40)]);
        if (loseRefCreate) { loseRefCreate = false; throw new Error('simulated lost HTTP response after ref created'); }
        return Response.json({ ref: body.ref, object: { sha: body.sha, type: 'commit' } }, { status: 201 });
      }
      if (p.startsWith('/git/trees/') && (init.method ?? 'GET') === 'GET') {
        const sha = p.slice('/git/trees/'.length);
        const out = git(o.dir, ['ls-tree', '-r', sha]);
        const tree = out.split('\n').filter(Boolean).map((line: string) => {
          const [meta, path] = line.split('\t'); const [mode, type, entrySha] = meta.split(' ');
          return { path, mode, type, sha: entrySha };
        });
        return Response.json({ sha, tree, truncated: false });
      }
      if (p === '/git/trees' && init.method === 'POST') {
        stats.tree++;
        const index = join(root, name + '-tree-index-' + (++treeSeq)); const env = { GIT_INDEX_FILE: index };
        git(o.dir, ['read-tree', body.base_tree], undefined, env);
        for (const e of body.tree) git(o.dir, ['update-index', '--add', '--cacheinfo', '100644,' + e.sha + ',' + e.path], undefined, env);
        const tree = git(o.dir, ['write-tree'], undefined, env);
        return Response.json({ sha: tree }, { status: 201 });
      }
      if (p === '/git/commits' && init.method === 'POST') {
        stats.commit++;
        const args = ['commit-tree', body.tree, '-m', body.message];
        for (const parent of body.parents ?? []) args.push('-p', parent);
        const sha = git(o.dir, args);
        return Response.json({ sha }, { status: 201 });
      }
      if (p.startsWith('/git/commits/')) {
        const sha = p.slice('/git/commits/'.length);
        const tree = git(o.dir, ['rev-parse', sha + '^{tree}']);
        const parents = git(o.dir, ['rev-list', '--parents', '-n', '1', sha]).split(' ').slice(1).map((s: string) => ({ sha: s }));
        return Response.json({ sha, tree: { sha: tree }, parents });
      }
      if (p.startsWith('/git/blobs') && init.method === 'POST') {
        stats.blob++;
        const sha = git(o.dir, ['hash-object', '-w', '--stdin'], Buffer.from(body.content, 'base64'));
        return Response.json({ sha }, { status: 201 });
      }
      if (p.startsWith('/git/blobs/')) {
        const sha = p.slice('/git/blobs/'.length), bytes = execFileSync('git', ['-C', o.dir, 'cat-file', 'blob', sha]);
        return Response.json({ sha, encoding: 'base64', content: bytes.toString('base64') });
      }
      if (p.startsWith('/commits/')) {
        const sha = p.slice('/commits/'.length);
        const parents = git(o.dir, ['rev-list', '--parents', '-n', '1', sha]).split(' ').slice(1).map((s: string) => ({ sha: s }));
        const message = git(o.dir, ['show', '-s', '--format=%B', sha]);
        const files = git(o.dir, ['diff-tree', '--no-commit-id', '--name-status', '-r', sha]).split('\n').filter(Boolean).map((x: string) => {
          const [status, filename] = x.split('\t');
          return { filename, status: status === 'A' ? 'added' : 'modified', sha: git(o.dir, ['rev-parse', sha + ':' + filename]) };
        });
        return Response.json({ sha, parents, commit: { message }, files });
      }
      throw new Error('unexpected endpoint ' + p);
    },
  };
  return {
    owners, makeJob, jobs, deps, stats, git, ref, checkpoints,
    flags: {
      creditDenied: () => { creditOk = false; }, failModel: () => { failModel = true; },
      wrongModel: () => { wrongModel = true; }, workflows: () => { workflowsExist = true; },
      loseRefCreate: () => { loseRefCreate = true; }, setFiles: (f: Array<{ path: string; content: string }>) => { modelFiles = f; },
    },
  };
}

test('two owners: general job plans, stages a branch with create+modify, verifies by readback; main untouched', async (t) => {
  const f = fixture(t), a = f.makeJob('alice'), b = f.makeJob('bob');
  for (const [job, o] of [[a, f.owners.alice], [b, f.owners.bob]] as Array<[GeneralJob, any]>) {
    const checkpoint = await prepareCustomerGeneralJob(f.deps as never, job.runId, job.ownerId);
    assert.equal(checkpoint.files.length, 2);
    assert.deepEqual(checkpoint.files.map((x) => x.action).sort(), ['create', 'modify']);
    const result = await publishCustomerGeneralJob(f.deps as never, job.runId, job.ownerId);
    assert.equal(result.status, 'general_staged');
    assert.equal(result.testsVerified, false);
    assert.equal(result.deploymentVerified, false);
    assert.equal(result.branch, 'invicta/job-' + job.runId);
    assert.equal(f.ref(o, 'main'), o.base);
    assert.equal(f.git(o.dir, ['rev-parse', result.commit + '^']), o.base);
    assert.match(f.git(o.dir, ['show', result.commit + ':index.html']), /Customer One Bakery/);
    assert.match(f.git(o.dir, ['show', result.commit + ':README.md']), /Website staged by Invicta/);
    assert.equal(f.jobs.get(job.runId).state, 'staged');
  }
  assert.equal(f.stats.model, 2);
  assert.ok(!JSON.stringify([...f.checkpoints.values()]).includes('Customer One Bakery'));
});

test('lost response after branch creation reconciles by readback without a second model call or commit', async (t) => {
  const f = fixture(t), a = f.makeJob('alice');
  await prepareCustomerGeneralJob(f.deps as never, a.runId, a.ownerId);
  f.flags.loseRefCreate();
  const first = await publishCustomerGeneralJob(f.deps as never, a.runId, a.ownerId);
  const second = await publishCustomerGeneralJob(f.deps as never, a.runId, a.ownerId);
  assert.equal(first.commit, second.commit);
  assert.equal(f.stats.model, 1);
  assert.equal(f.stats.commit, 1);
  assert.equal(f.stats.refCreate, 1);
});

test('wrong model receipt fences replay and writes no blob, tree or branch', async (t) => {
  const f = fixture(t), a = f.makeJob('alice');
  f.flags.wrongModel();
  await assert.rejects(prepareCustomerGeneralJob(f.deps as never, a.runId, a.ownerId), /INVICTA_GENERAL_MODEL_RECEIPT_UNVERIFIED/);
  await assert.rejects(prepareCustomerGeneralJob(f.deps as never, a.runId, a.ownerId), /INVICTA_GENERAL_INFERENCE_RECONCILIATION_REQUIRED/);
  assert.equal(f.stats.model, 1);
  assert.equal(f.stats.blob, 0);
  assert.equal(f.stats.tree, 0);
  assert.equal(f.ref(f.owners.alice, 'invicta/job-' + a.runId), null);
});

test('denied paths from the model are refused before any repository write', async (t) => {
  for (const bad of ['.env', '../escape.ts', '.github/workflows/ci.yml', 'src/auth/token.ts', 'node_modules/pkg/index.js', 'assets/logo.exe', 'auth/logo.png']) {
    const f = fixture(t), a = f.makeJob('alice');
    f.flags.setFiles([{ path: bad, content: 'x = 1\n' }]);
    await assert.rejects(prepareCustomerGeneralJob(f.deps as never, a.runId, a.ownerId), /INVICTA_GENERAL_FILE_SCOPE_DENIED/);
    assert.equal(f.stats.blob, 0);
    assert.throws(() => assertGeneralPath(bad), /INVICTA_GENERAL_FILE_SCOPE_DENIED/);
  }
});

test('svg is admitted as the text file it is', () => {
  // Jan 1, 2027: the planner authors logos as SVG markup; fencing
  // the format as an uncreatable picture killed three demo jobs in
  // a row (42a6574f lineage through 850409c9). The segment denials
  // still apply to it — 'auth/logo.svg' stays refused above the
  // same way 'auth/logo.png' is.
  assert.equal(assertGeneralPath('assets/logo.svg'), 'assets/logo.svg');
  assert.equal(assertGeneralPath('logo.svg'), 'logo.svg');
  assert.throws(() => assertGeneralPath('auth/logo.svg'), /INVICTA_GENERAL_FILE_SCOPE_DENIED/);
});

test('an unreferenced image placeholder costs nothing and cannot become a git blob', async (t) => {
  const f = fixture(t), job = f.makeJob('alice');
  f.flags.setFiles([{ path: 'assets/logo.png', content: 'fake' }]);
  let calls = 0;
  const deps = { ...f.deps, createImage: async () => { calls++; throw new Error('unexpected'); } };
  await assert.rejects(prepareCustomerGeneralJob(deps as never, job.runId, job.ownerId), /INVICTA_GENERAL_NO_VALID_CHANGE/);
  assert.equal(calls, 0);
  assert.deepEqual([f.stats.blob, f.stats.tree, f.stats.commit, f.stats.refCreate], [0, 0, 0, 0]);
});

test('a referenced picture is created once and only the provider bytes are published', async (t) => {
  const f = fixture(t), job = f.makeJob('alice');
  f.flags.setFiles([
    { path: 'index.html', content: '<img src="assets/logo.png" alt="Bakery logo">' },
    { path: 'css/main.css', content: 'body { background: url("../assets/logo.png?v=1"); }' },
    { path: 'assets/logo.png', content: 'fake' },
  ]);
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  let calls = 0;
  const deps = { ...f.deps, createImage: async () => {
    calls++;
    return { bytes, contentType: 'image/png', creditsCharged: 1 };
  } };
  await prepareCustomerGeneralJob(deps as never, job.runId, job.ownerId);
  const result = await publishCustomerGeneralJob(deps as never, job.runId, job.ownerId);
  assert.equal(calls, 1);
  assert.equal(f.stats.blob, 3);
  assert.deepEqual(execFileSync('git', ['-C', f.owners.alice.dir, 'show', result.commit + ':assets/logo.png']), bytes);
});

test('an unchanged stylesheet can repair a missing relative image without rewriting the stylesheet', async (t) => {
  const f = fixture(t), owner = f.owners.alice;
  const content = 'body { background: url("../assets/hero.jpg?v=1"); }';
  mkdirSync(join(owner.dir, 'css'));
  writeFileSync(join(owner.dir, 'css/main.css'), content);
  f.git(owner.dir, ['add', '.']);
  f.git(owner.dir, ['commit', '-m', 'existing page']);
  owner.base = f.git(owner.dir, ['rev-parse', 'HEAD']);
  const job = f.makeJob('alice');
  f.flags.setFiles([{ path: 'css/main.css', content }]);
  const deps = { ...f.deps, createImage: async () => ({
    bytes: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), contentType: 'image/jpeg', creditsCharged: 1,
  }) };
  const checkpoint = await prepareCustomerGeneralJob(deps as never, job.runId, job.ownerId);
  assert.deepEqual(checkpoint.files.map(file => file.path), ['assets/hero.jpg']);
});

test('a forbidden image reference is refused before image generation', async (t) => {
  const f = fixture(t), job = f.makeJob('alice');
  f.flags.setFiles([{ path: 'index.html', content: '<img src="/auth/logo.png">' }]);
  let calls = 0;
  const deps = { ...f.deps, createImage: async () => { calls++; throw new Error('unexpected'); } };
  await assert.rejects(prepareCustomerGeneralJob(deps as never, job.runId, job.ownerId), /INVICTA_GENERAL_FILE_SCOPE_DENIED/);
  assert.equal(calls, 0);
  assert.equal(f.stats.refCreate, 0);
});

test('a plan that changes nothing is an honest failure, not a staged success', async (t) => {
  const f = fixture(t), a = f.makeJob('alice');
  f.flags.setFiles([{ path: 'README.md', content: '# alice workspace\n' }]);
  await assert.rejects(prepareCustomerGeneralJob(f.deps as never, a.runId, a.ownerId), /INVICTA_GENERAL_NO_VALID_CHANGE/);
  assert.equal(f.ref(f.owners.alice, 'invicta/job-' + a.runId), null);
});

test('repository with workflow files is refused before the model is called', async (t) => {
  const f = fixture(t), a = f.makeJob('alice');
  f.flags.workflows();
  await assert.rejects(prepareCustomerGeneralJob(f.deps as never, a.runId, a.ownerId), /INVICTA_GENERAL_AUTOMATIC_EXECUTION_UNVERIFIED/);
  assert.equal(f.stats.model, 0);
});

test('denied credit receipt blocks every provider call', async (t) => {
  const f = fixture(t), a = f.makeJob('alice');
  f.flags.creditDenied();
  await assert.rejects(prepareCustomerGeneralJob(f.deps as never, a.runId, a.ownerId), /INVICTA_GENERAL_CREDIT_RECEIPT_UNVERIFIED/);
  assert.equal(f.stats.calls.length, 0);
  assert.equal(f.stats.model, 0);
});

test('page referencing a photo: the job creates it, stages it as a provisioned plan row, and publishes it', async (t) => {
  const f = fixture(t), a = f.makeJob('alice');
  f.flags.setFiles([
    { path: 'index.html', content: '<!doctype html>\n<h1>Mabel\'s Hearth Bakery</h1>\n<img src="hero.jpg" alt="Fresh sourdough on the counter">\n<ul><li>Sourdough loaf</li></ul>\n' },
    { path: 'styles.css', content: 'body { font-family: Georgia, serif; }\n' },
  ]);
  const recorded: Array<Array<{ path: string; creditsCharged: number; standIn: boolean }>> = [];
  const deps = {
    ...f.deps,
    createImage: async (_prompt: string) => ({ bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]), contentType: 'image/jpeg', creditsCharged: 1 }),
    recordAssets: async (assets: Array<{ path: string; creditsCharged: number; standIn: boolean }>) => { recorded.push(assets); },
  };
  const checkpoint = await prepareCustomerGeneralJob(deps as never, a.runId, a.ownerId);
  const hero = checkpoint.files.find((x) => x.path === 'hero.jpg');
  assert.ok(hero, 'the referenced photo is in the plan');
  assert.equal(hero.action, 'create');
  assert.equal(hero.source, 'provisioned');
  assert.equal(checkpoint.files.find((x) => x.path === 'index.html')?.source, 'model');
  assert.equal(checkpoint.files.find((x) => x.path === 'styles.css')?.source, 'model');
  assert.deepEqual(recorded.flat().map((x) => x.path), ['hero.jpg']);
  const result = await publishCustomerGeneralJob(deps as never, a.runId, a.ownerId);
  assert.equal(result.status, 'general_staged');
  assert.ok(result.files.some((x) => x.path === 'hero.jpg'), 'the provisioned photo is in the staged result');
  assert.equal(f.jobs.get(a.runId).state, 'staged');
  assert.equal(f.ref(f.owners.alice, 'main'), f.owners.alice.base);
});

test('page referencing a photo with no creation seam stages with drawn art in the picture\'s place (cure, Dec 30, 2026)', async (t) => {
  const f = fixture(t), a = f.makeJob('alice', { goal: MABEL_GOAL });
  f.flags.setFiles([
    { path: 'index.html', content: '<!doctype html>\n<h1>Mabel\'s Oven</h1>\n<img src="hero.jpg" alt="Fresh bread and pastries">\n<p>Call to Order (317) 314-3757</p>\n<p>Visit us at 214 West Main Street.</p>\n' },
  ]);
  const checkpoint = await prepareCustomerGeneralJob(f.deps as never, a.runId, a.ownerId);
  assert.deepEqual(checkpoint.files.map((x) => x.path), ['index.html'], 'no phantom hero.jpg is planned');
  const result = await publishCustomerGeneralJob(f.deps as never, a.runId, a.ownerId);
  assert.equal(result.status, 'general_staged');
  const staged = f.git(f.owners.alice.dir, ['show', result.commit + ':index.html']);
  assert.match(staged, /<svg/, 'drawn art stands where the picture belongs');
  assert.match(staged, /Drawn artwork/, 'the art says what it is');
  assert.doesNotMatch(staged, /src="hero\.jpg"/, 'no reference is left pointing at a file that does not exist');
});

// ---- In-job correction loop (Dec 29, 2026) ----
// The recorded production failure these cover: a Deep job whose
// GPU inference succeeded died as INVICTA_GENERAL_INVALID_MODEL_
// OUTPUT on the model's first imperfect answer, with the answer
// recorded nowhere. The lane now names the defect back inside
// the same job (the platform lane's loop) and only fails when
// the turn bound is exhausted — with the evidence attached.

const MABEL_GOAL = "Build a one-page website for Mabel's Oven, a small bakery at 214 West Main Street. The page needs: a hero photo of fresh bread and pastries, the bakery name in big letters, a menu section listing sourdough loaf $8, butter croissant $4.50, cinnamon roll $5, and coffee $3, opening hours Monday to Friday 7 AM to 3 PM and Saturday 8 AM to noon, and a 'Call to Order' button with the phone number (317) 314-3757. Use cream, burgundy, and gold colors and make it look warm and professional.";

const mabelHtml = (extraHead = '') => '<!doctype html>\n<html><head><title>Mabel\'s Oven</title>' + extraHead + '</head><body style="background:#FFF6E9;color:#4A0E18">\n<h1 style="font-size:64px;color:#7A1E2B">Mabel\'s Oven</h1>\n<img src="hero.jpg" alt="Fresh bread and pastries">\n<h2>Menu</h2>\n<ul><li>Sourdough loaf $8</li><li>Butter croissant $4.50</li><li>Cinnamon roll $5</li><li>Coffee $3</li></ul>\n<p>Monday to Friday 7 AM to 3 PM; Saturday 8 AM to noon.</p>\n<a href="tel:+13173143757" style="background:#C9A227;color:#4A0E18">Call to Order (317) 314-3757</a>\n<p>Visit us at 214 West Main Street.</p>\n</body></html>\n';

const mabelPlan = (html: string) => JSON.stringify({
  files: [{ path: 'index.html', content: html }],
  assets: [{ path: 'hero.jpg', prompt: 'Fresh bread and pastries on the counter of a small bakery', customerOwn: false }],
});

function scriptedAdapter(outputs: Array<string>, usage = { promptTokens: 100, completionTokens: 500, totalTokens: 600 }) {
  let turn = 0; const prompts: any[] = [];
  const adapter = async (profile: any) => ({
    provider: profile.provider, model: profile.model, tier: 'gpu' as const, available: async () => true,
    invoke: async (input: any) => {
      prompts.push(JSON.parse(input.prompt));
      const content = outputs[Math.min(turn, outputs.length - 1)]; turn++;
      return { provider: profile.provider, model: profile.model, content, usage };
    },
  });
  return { adapter, prompts, turns: () => turn };
}

const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x02, 0xff, 0xd9]);

test('correction loop: a fenced JSON answer is named back, corrected, and the job stages with a two-phase receipt', async (t) => {
  const f = fixture(t);
  const job = f.makeJob('alice', { goal: MABEL_GOAL, intensity: 'deep' });
  const scripted = scriptedAdapter(['```json\n' + mabelPlan(mabelHtml()) + '\n```', mabelPlan(mabelHtml())]);
  const turns: any[] = [];
  const deps = {
    ...f.deps, adapter: scripted.adapter,
    createImage: async (_prompt: string) => ({ bytes: jpegBytes, contentType: 'image/jpeg', creditsCharged: 1 }),
    recordTurn: async (record: any) => { turns.push(structuredClone(record)); },
  };
  const checkpoint = await prepareCustomerGeneralJob(deps as never, job.runId, job.ownerId);
  assert.equal(scripted.turns(), 2);
  assert.match(scripted.prompts[1].instruction, /CORRECTION — your previous answer to this same goal was rejected: an answer was not valid JSON/);
  assert.equal(turns.length, 2);
  assert.match(turns[0].defects.join(' '), /not valid JSON in the exact shape asked/);
  assert.deepEqual(turns[1].defects, []);
  assert.equal(checkpoint.inference.phases, 2);
  assert.equal(checkpoint.inference.completionTokens, 1000);
  const hero = checkpoint.files.find((x) => x.path === 'hero.jpg');
  assert.ok(hero && hero.source === 'provisioned', 'hero.jpg planned as a provisioned file');
  const result = await publishCustomerGeneralJob(deps as never, job.runId, job.ownerId);
  assert.equal(result.status, 'general_staged');
  assert.deepEqual(execFileSync('git', ['-C', f.owners.alice.dir, 'show', result.commit + ':hero.jpg']), jpegBytes);
  assert.match(f.git(f.owners.alice.dir, ['show', result.commit + ':index.html']), /Mabel's Oven/);
});

test('correction loop: an undeliverable favicon reference is a named defect the model can cure', async (t) => {
  const f = fixture(t);
  const job = f.makeJob('alice', { goal: MABEL_GOAL, intensity: 'deep' });
  const scripted = scriptedAdapter([mabelPlan(mabelHtml('<link rel="icon" href="favicon.ico">')), mabelPlan(mabelHtml())]);
  const turns: any[] = [];
  const deps = {
    ...f.deps, adapter: scripted.adapter,
    createImage: async (_prompt: string) => ({ bytes: jpegBytes, contentType: 'image/jpeg', creditsCharged: 1 }),
    recordTurn: async (record: any) => { turns.push(structuredClone(record)); },
  };
  const checkpoint = await prepareCustomerGeneralJob(deps as never, job.runId, job.ownerId);
  assert.equal(scripted.turns(), 2);
  assert.match(turns[0].defects.join(' '), /referenced files that were not delivered \(index\.html -> favicon\.ico\)/);
  assert.match(scripted.prompts[1].instruction, /favicon\.ico/);
  assert.equal(checkpoint.inference.phases, 2);
  const result = await publishCustomerGeneralJob(deps as never, job.runId, job.ownerId);
  assert.equal(result.status, 'general_staged');
});

test('regression (f5d34f7a): a picture whose creation genuinely fails is a named failure — the job never passes with drawn art in its place', async (t) => {
  const f = fixture(t);
  const job = f.makeJob('alice', { goal: MABEL_GOAL, intensity: 'deep' });
  const scripted = scriptedAdapter([mabelPlan(mabelHtml())]);
  const turns: any[] = [];
  let imageCalls = 0;
  const deps = {
    ...f.deps, adapter: scripted.adapter,
    createImage: async (_prompt: string) => { imageCalls++; throw new Error('429 You have no credits remaining. Add credits to continue using the API.'); },
    recordTurn: async (record: any) => { turns.push(structuredClone(record)); },
  };
  // The Dec 30, 2026 live proof on the fixed-dialect build: the
  // page referenced hero.jpg, creation WAS attempted, the provider
  // refused (429, account out of credits), and the job PASSED with
  // drawn art where the photograph belonged. That pass is the
  // defect this test pins: creation is retried on every correction
  // turn, every turn's record names the image-creation failure,
  // no turn claims a drawn-art cure, and at the bound the job
  // fails with the failure in its failure detail.
  let caught: any = null;
  try { await prepareCustomerGeneralJob(deps as never, job.runId, job.ownerId); } catch (e) { caught = e; }
  assert.ok(caught, 'prepare must reject — a photo the goal demands was never created');
  assert.match(caught.message, /INVICTA_GENERAL_INVALID_MODEL_OUTPUT/);
  assert.equal(scripted.turns(), 4, 'creation is retried across the correction loop, then the job fails truthfully');
  assert.ok(imageCalls >= 4, 'creation was attempted on every turn');
  for (const turn of turns) {
    assert.match(turn.defects.join(' '), /image creation failed for hero\.jpg: 429 You have no credits remaining/, 'every turn names the failure: ' + turn.defects.join(' | '));
    assert.ok(!turn.cures.some((c: string) => /placed drawn artwork/.test(c)), 'no turn cures the failure into drawn art');
    assert.deepEqual(turn.imagesCreated, [], 'no picture is recorded as created');
  }
  assert.match(caught.failureDetail?.defects?.join(' ') ?? '', /image creation failed for hero\.jpg: 429/, 'the failure detail carries the named image-creation failure');
  assert.equal(f.jobs.get(job.runId).state, 'planning', 'nothing staged — the job did not pass');
});

test('correction loop: an answer that never conforms exhausts the bound and the failure carries its evidence', async (t) => {
  const f = fixture(t);
  const job = f.makeJob('alice', { goal: MABEL_GOAL, intensity: 'deep' });
  const scripted = scriptedAdapter(['```json\n{"files":[]}\n```']);
  const deps = { ...f.deps, adapter: scripted.adapter };
  let caught: any = null;
  try { await prepareCustomerGeneralJob(deps as never, job.runId, job.ownerId); } catch (e) { caught = e; }
  assert.ok(caught, 'prepare must reject');
  assert.match(caught.message, /INVICTA_GENERAL_INVALID_MODEL_OUTPUT/);
  assert.equal(scripted.turns(), 4);
  assert.equal(caught.failureDetail?.stage, 'parse');
  assert.ok(caught.failureDetail?.outputExcerpt?.startsWith('```'), 'excerpt shows the fencing');
  assert.match(caught.failureDetail?.defects?.join(' ') ?? '', /not valid JSON in the exact shape asked/);
  assert.equal(f.checkpoints.has(job.runId), false);
});
test('cure: a page that never mentions the photo the goal demands gets the picture created and placed by the executor', async (t) => {
  const f = fixture(t);
  const job = f.makeJob('alice', { goal: MABEL_GOAL, intensity: 'deep' });
  // The Dec 30, 2026 proof job's turn-1 shape: a complete-looking
  // page (visible phone, address, menu, hours) that simply never
  // mentions the hero photo — no reference, no assets declaration.
  // Before the cure this was a named defect for the correction
  // loop; the executor now creates the picture itself, through
  // the same provisioning path declared assets use, and places
  // it at the top of the page — in the same turn.
  const noPhotoHtml = '<!doctype html>\n<html><head><title>Mabel\'s Oven</title></head><body>\n<h1>Mabel\'s Oven</h1>\n<h2>Menu</h2>\n<ul><li>Sourdough loaf $8</li><li>Butter croissant $4.50</li><li>Cinnamon roll $5</li><li>Coffee $3</li></ul>\n<p>Monday to Friday 7 AM to 3 PM; Saturday 8 AM to noon.</p>\n<p>Call to Order (317) 314-3757</p>\n<p>Visit us at 214 West Main Street.</p>\n</body></html>\n';
  const scripted = scriptedAdapter([JSON.stringify({ files: [{ path: 'index.html', content: noPhotoHtml }] })]);
  const turns: any[] = [];
  const deps = {
    ...f.deps, adapter: scripted.adapter,
    createImage: async (_prompt: string) => ({ bytes: jpegBytes, contentType: 'image/jpeg', creditsCharged: 1 }),
    recordTurn: async (record: any) => { turns.push(structuredClone(record)); },
  };
  const checkpoint = await prepareCustomerGeneralJob(deps as never, job.runId, job.ownerId);
  assert.equal(scripted.turns(), 1);
  assert.deepEqual(turns[0].defects, []);
  assert.ok(turns[0].cures.some((c: string) => /created the picture and placed it at the top of the page/.test(c)), 'the cure is recorded on the job');
  assert.equal(checkpoint.inference.phases, 1);
  const hero = checkpoint.files.find((x) => x.path === 'hero.jpg');
  assert.ok(hero && hero.source === 'provisioned', 'hero.jpg planned as a provisioned file');
  const result = await publishCustomerGeneralJob(deps as never, job.runId, job.ownerId);
  assert.equal(result.status, 'general_staged');
  assert.match(f.git(f.owners.alice.dir, ['show', result.commit + ':index.html']), /<img src="hero\.jpg"/);
});

test('cure: a phone number carried only in a tel: link target is printed as visible text by the executor', async (t) => {
  const f = fixture(t);
  const job = f.makeJob('alice', { goal: MABEL_GOAL, intensity: 'deep' });
  // The proof job's second miss: the number exists only inside the
  // tel: href, which no visitor ever reads. The executor prints
  // the goal's own number in the call-to-action's text — the
  // button's styling, the number a visitor can read.
  const hrefOnlyHtml = mabelHtml().replace('>Call to Order (317) 314-3757</a>', '>Call to Order</a>');
  const scripted = scriptedAdapter([mabelPlan(hrefOnlyHtml)]);
  const turns: any[] = [];
  const deps = {
    ...f.deps, adapter: scripted.adapter,
    createImage: async (_prompt: string) => ({ bytes: jpegBytes, contentType: 'image/jpeg', creditsCharged: 1 }),
    recordTurn: async (record: any) => { turns.push(structuredClone(record)); },
  };
  const checkpoint = await prepareCustomerGeneralJob(deps as never, job.runId, job.ownerId);
  assert.equal(scripted.turns(), 1);
  assert.deepEqual(turns[0].defects, []);
  assert.ok(turns[0].cures.some((c: string) => /printed it in the page's call-to-action/.test(c)), 'the cure is recorded on the job');
  assert.equal(checkpoint.inference.phases, 1);
  const result = await publishCustomerGeneralJob(deps as never, job.runId, job.ownerId);
  assert.equal(result.status, 'general_staged');
  assert.match(f.git(f.owners.alice.dir, ['show', result.commit + ':index.html']), />Call to Order \(317\) 314-3757<\/a>/);
});

test('cure: a page missing the street address the goal names gets it printed by the executor', async (t) => {
  const f = fixture(t);
  const job = f.makeJob('alice', { goal: MABEL_GOAL, intensity: 'deep' });
  const noAddressHtml = mabelHtml().replace('<p>Visit us at 214 West Main Street.</p>', '');
  const scripted = scriptedAdapter([mabelPlan(noAddressHtml)]);
  const turns: any[] = [];
  const deps = {
    ...f.deps, adapter: scripted.adapter,
    createImage: async (_prompt: string) => ({ bytes: jpegBytes, contentType: 'image/jpeg', creditsCharged: 1 }),
    recordTurn: async (record: any) => { turns.push(structuredClone(record)); },
  };
  const checkpoint = await prepareCustomerGeneralJob(deps as never, job.runId, job.ownerId);
  assert.equal(scripted.turns(), 1);
  assert.deepEqual(turns[0].defects, []);
  assert.ok(turns[0].cures.some((c: string) => /printed the address in the page/.test(c)), 'the cure is recorded on the job');
  assert.equal(checkpoint.inference.phases, 1);
  const result = await publishCustomerGeneralJob(deps as never, job.runId, job.ownerId);
  assert.equal(result.status, 'general_staged');
  assert.match(f.git(f.owners.alice.dir, ['show', result.commit + ':index.html']), /<p>214 West Main Street<\/p>/);
});

test('goal gate: a page that would render blank is named back and cured', async (t) => {
  const f = fixture(t);
  const job = f.makeJob('alice');
  const blankHtml = '<!doctype html>\n<html><head><title>Sample Bakery</title></head><body>\n</body></html>\n';
  const realHtml = '<!doctype html>\n<html><head><title>Sample Bakery</title></head><body>\n<h1>Sample Bakery</h1>\n<p>Fresh bread every morning, baked on site.</p>\n</body></html>\n';
  const scripted = scriptedAdapter([
    JSON.stringify({ files: [{ path: 'index.html', content: blankHtml }] }),
    JSON.stringify({ files: [{ path: 'index.html', content: realHtml }] }),
  ]);
  const turns: any[] = [];
  const deps = {
    ...f.deps, adapter: scripted.adapter,
    recordTurn: async (record: any) => { turns.push(structuredClone(record)); },
  };
  const checkpoint = await prepareCustomerGeneralJob(deps as never, job.runId, job.ownerId);
  assert.equal(scripted.turns(), 2);
  assert.match(turns[0].defects.join(' '), /the page would render blank/);
  assert.deepEqual(turns[1].defects, []);
  assert.equal(checkpoint.inference.phases, 2);
});

test('cure: the exact f5437b0a shape — undeclared hero reference, tel:-only phone, missing address, creation down — phone and address still cure, but the job fails on the picture', async (t) => {
  const f = fixture(t);
  const job = f.makeJob('alice', { goal: MABEL_GOAL, intensity: 'deep' });
  // The live proof job's shape, scripted identically on every
  // turn: the page references hero.jpg but the plan never declares
  // it, the phone rides only in the tel: target, the address is
  // absent — and picture creation throws, as it did in production
  // (the provider seam was never hydrated). The phone and address
  // cures still fire deterministically on every turn (the morning
  // proof's passing cures must not regress), but under the Dec 30,
  // 2026 failure-visibility rule the picture's genuine creation
  // failure is a named defect, not a drawn-art cure: the job
  // exhausts the bound and fails with the failure in its record.
  const defectiveHtml = mabelHtml()
    .replace('>Call to Order (317) 314-3757</a>', '>Call to Order</a>')
    .replace('<p>Visit us at 214 West Main Street.</p>', '');
  const defectivePlan = JSON.stringify({ files: [{ path: 'index.html', content: defectiveHtml }] });
  const scripted = scriptedAdapter([defectivePlan]);
  const turns: any[] = [];
  let imageCalls = 0;
  const deps = {
    ...f.deps, adapter: scripted.adapter,
    createImage: async (_prompt: string) => { imageCalls++; throw new Error('No AI image provider available'); },
    recordTurn: async (record: any) => { turns.push(structuredClone(record)); },
  };
  let caught: any = null;
  try { await prepareCustomerGeneralJob(deps as never, job.runId, job.ownerId); } catch (e) { caught = e; }
  assert.ok(caught, 'prepare must reject — the demanded picture was never created');
  assert.match(caught.message, /INVICTA_GENERAL_INVALID_MODEL_OUTPUT/);
  assert.equal(scripted.turns(), 4, 'the bound is exhausted retrying creation');
  assert.ok(imageCalls >= 1, 'creation was attempted through the provisioning path');
  assert.ok(turns[0].cures.some((c: string) => /phone number \(317\) 314-3757/.test(c)), 'the phone cure still fires');
  assert.ok(turns[0].cures.some((c: string) => /address 214 West Main Street/.test(c)), 'the address cure still fires');
  assert.ok(!turns[0].cures.some((c: string) => /placed drawn artwork/.test(c)), 'no drawn-art cure is claimed for the failed picture');
  assert.match(turns[0].defects.join(' '), /image creation failed for hero\.jpg: No AI image provider available/, 'the failure is named on the turn record');
  assert.match(caught.failureDetail?.defects?.join(' ') ?? '', /image creation failed for hero\.jpg/, 'the failure detail names the image-creation failure');
});

test('cure: the f5437b0a shape with creation working provisions the referenced-but-undeclared hero and stages it', async (t) => {
  const f = fixture(t);
  const job = f.makeJob('alice', { goal: MABEL_GOAL, intensity: 'deep' });
  const defectiveHtml = mabelHtml()
    .replace('>Call to Order (317) 314-3757</a>', '>Call to Order</a>')
    .replace('<p>Visit us at 214 West Main Street.</p>', '');
  const defectivePlan = JSON.stringify({ files: [{ path: 'index.html', content: defectiveHtml }] });
  const scripted = scriptedAdapter([defectivePlan]);
  const turns: any[] = [];
  const deps = {
    ...f.deps, adapter: scripted.adapter,
    createImage: async (_prompt: string) => ({ bytes: jpegBytes, contentType: 'image/jpeg', creditsCharged: 1 }),
    recordTurn: async (record: any) => { turns.push(structuredClone(record)); },
  };
  const checkpoint = await prepareCustomerGeneralJob(deps as never, job.runId, job.ownerId);
  assert.equal(scripted.turns(), 1);
  assert.deepEqual(turns[0].defects, []);
  const hero = checkpoint.files.find((x) => x.path === 'hero.jpg');
  assert.ok(hero && hero.source === 'provisioned', 'the undeclared reference was provisioned through the declared-asset path');
  const result = await publishCustomerGeneralJob(deps as never, job.runId, job.ownerId);
  assert.equal(result.status, 'general_staged');
  assert.deepEqual(execFileSync('git', ['-C', f.owners.alice.dir, 'show', result.commit + ':hero.jpg']), jpegBytes);
  const staged = f.git(f.owners.alice.dir, ['show', result.commit + ':index.html']);
  assert.match(staged, />Call to Order \(317\) 314-3757<\/a>/);
  assert.match(staged, /214 West Main Street/);
});

test('correction loop: a missing non-image reference on every turn still exhausts the bound and fails truthfully with evidence', async (t) => {
  const f = fixture(t);
  const job = f.makeJob('alice', { goal: MABEL_GOAL, intensity: 'deep' });
  // A favicon is not in the cure's class (the goal never asks for
  // it and the system does not invent files): the loop names it,
  // the model never cures it, and the job fails at the bound with
  // the reference recorded — the truthful-failure path is intact.
  const scripted = scriptedAdapter([mabelPlan(mabelHtml('<link rel="icon" href="favicon.ico">'))]);
  const deps = {
    ...f.deps, adapter: scripted.adapter,
    createImage: async (_prompt: string) => ({ bytes: jpegBytes, contentType: 'image/jpeg', creditsCharged: 1 }),
  };
  let caught: any = null;
  try { await prepareCustomerGeneralJob(deps as never, job.runId, job.ownerId); } catch (e) { caught = e; }
  assert.ok(caught, 'prepare must reject');
  assert.match(caught.message, /INVICTA_GENERAL_INVALID_MODEL_OUTPUT/);
  assert.equal(scripted.turns(), 4);
  assert.equal(caught.failureDetail?.stage, 'references');
  assert.ok((caught.failureDetail?.unresolved ?? []).some((r: string) => r.includes('favicon.ico')));
  assert.equal(f.checkpoints.has(job.runId), false);
});

test('goal gate: a goal with no photo, phone or address asks stages in one turn with no defects', async (t) => {
  const f = fixture(t);
  const job = f.makeJob('alice');
  const page = '<!doctype html>\n<html><head><title>Sample Bakery</title></head><body>\n<h1>Sample Bakery</h1>\n<p>Fresh bread every morning, baked on site.</p>\n</body></html>\n';
  const scripted = scriptedAdapter([JSON.stringify({ files: [{ path: 'index.html', content: page }] })]);
  const turns: any[] = [];
  const deps = {
    ...f.deps, adapter: scripted.adapter,
    recordTurn: async (record: any) => { turns.push(structuredClone(record)); },
  };
  const checkpoint = await prepareCustomerGeneralJob(deps as never, job.runId, job.ownerId);
  assert.equal(scripted.turns(), 1);
  assert.equal(turns.length, 1);
  assert.deepEqual(turns[0].defects, []);
  assert.equal(checkpoint.inference.phases, 1);
  const result = await publishCustomerGeneralJob(deps as never, job.runId, job.ownerId);
  assert.equal(result.status, 'general_staged');
});
