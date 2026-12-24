import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

const workflow = readFileSync('.github/workflows/verify-paris-production-authorization.yml', 'utf8');
const step = workflow.slice(workflow.indexOf('- name: Verify OpenHands retirement on the serving revision'));
const match = step.match(/python3 - <<'PY'\n([\s\S]*?)\n          PY/);
if (!match) throw Error('Retirement verification Python step not found');
const source = match[1].replace(/^          /gm, '');
const sha = 'a'.repeat(40);
const retired = { diagnosticVersion: 2, readOnly: true, agentStarted: false,
  writeAuthority: 'not_exercised', commit: sha, revision: 'admin-fixture', credentialRead: false,
  providerRequestMade: false, status: 'retired', verified: false, retired: true, engineeringProvider: 'elevate-owned' };

function execute(payload: unknown) {
  const fixture = `import io,json,urllib.request\nclass FixtureResponse(io.StringIO):\n    status=200\n` +
    `urllib.request.urlopen=lambda *args,**kwargs: FixtureResponse(${JSON.stringify(JSON.stringify(payload))})\n`;
  return spawnSync('python3', ['-c', fixture + source], {
    encoding: 'utf8', env: { ...process.env, PARIS_ID_TOKEN: 'fixture-identity', EXPECTED_SHA: sha },
  });
}

it('the actual production workflow accepts only the exact retired revision without provider traffic', () => {
  const result = execute(retired);
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ type: 'openhands_retirement', status: 'retired', providerRequestMade: false });
});

it.each([
  ['old active diagnostic', { diagnosticVersion: 1, status: 'read_authorization_verified', verified: true, providerRequestMade: true }],
  ['credential read', { credentialRead: true }],
  ['provider request', { providerRequestMade: true }],
  ['agent start', { agentStarted: true }],
  ['wrong source', { engineeringProvider: 'openhands' }],
  ['unknown status', { status: 'not_configured' }],
  ['missing retirement evidence', { retired: null }],
  ['false acceptance', { verified: true }],
] as const)('the actual production workflow rejects %s', (_label, patch) => {
  const result = execute({ ...retired, ...patch });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('OPENHANDS_RETIREMENT_UNVERIFIED');
});

it('the actual production workflow retains exact release matching', () => {
  const result = execute({ ...retired, commit: 'b'.repeat(40) });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('OPENHANDS_DIAGNOSTIC_LIVE_REVISION_MISMATCH');
});

const repairWorkflow = readFileSync('.github/workflows/paris-code-repair.yml', 'utf8');
const prepareStep = repairWorkflow.slice(repairWorkflow.indexOf('- name: Stage the PARIS patch'));
const prepareMatch = prepareStep.match(/python3 - <<'PY'\n([\s\S]*?)\n          PY/);
if (!prepareMatch) throw Error('Prepare Python step not found');
const prepareSource = prepareMatch[1].replace(/^          /gm, '');

function prepare(receipts: unknown[], options: { advancePerCall?: number } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'retired-provider-regression-'));
  const output = join(directory, 'output');
  // The fixture clock only moves when a test asks it to (advancePerCall), so
  // the repair deadline is exercised deterministically instead of by waiting.
  // Sleeps are recorded, never performed: a wait shows up as a fixture_sleep
  // line, which lets tests prove the loop waited instead of hot-polling.
  const fixture = `import io,json,urllib.request,time\n` +
    `receipts=json.loads(${JSON.stringify(JSON.stringify(receipts))})\n` +
    `clock={'now':1000.0,'advance':${options.advancePerCall ?? 0}}\n` +
    `time.monotonic=lambda: clock['now']\n` +
    `time.sleep=lambda seconds: print('fixture_sleep',seconds,flush=True)\n` +
    `def response(request,**kwargs):\n` +
    `    if 'identity.fixture' in request.full_url: return io.StringIO(json.dumps({'value':'fixture.identity.token'}))\n` +
    `    print('fixture_prepare_called',flush=True)\n` +
    `    clock['now']+=clock['advance']\n` +
    `    return io.StringIO(json.dumps(receipts.pop(0)))\n` +
    `urllib.request.urlopen=response\n`;
  try {
    const result = spawnSync('python3', ['-c', fixture + prepareSource], {
      encoding: 'utf8', env: { ...process.env, GITHUB_RUN_ID: '7', REPAIR_ID: '11111111-1111-4111-8111-111111111111',
        ADMIN_URL: 'https://admin.fixture', ACTIONS_ID_TOKEN_REQUEST_URL: 'https://identity.fixture/token',
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'fixture', GH_TOKEN: 'fixture', GITHUB_OUTPUT: output,
        PARIS_IDENTITY_HTTP_TIMEOUT_SECONDS: '5', PARIS_PREPARE_REQUEST_TIMEOUT_SECONDS: '5',
        PARIS_REPAIR_BUDGET_MINUTES: '1', PARIS_REPAIR_MAX_TURNS: '2', PARIS_REPAIR_MAX_GENERATIONS: '2' },
    });
    return { ...result, output: result.status === 0 ? readFileSync(output, 'utf8') : null };
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

it.each(['openhands', 'unknown-provider'])('prepare rejects %s pending receipts without polling or another mutation', provider => {
  const result = prepare([{ pending: true, provider, taskId: 'historical-task' }]);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('PARIS_RETIRED_OR_UNSUPPORTED_PROVIDER_RECEIPT');
  expect(result.stdout.match(/fixture_prepare_called/g)).toHaveLength(1);
  expect(result.stdout).not.toContain('fixture_sleep');
});

it.each([undefined, 'internal'])('prepare preserves owned continuation for provider %s', provider => {
  const result = prepare([{ pending: true, ...(provider ? { provider } : {}), turn: 1 }, { sha, baseSha: 'b'.repeat(40) }]);
  expect(result.status, result.stderr).toBe(0);
  expect(result.output).toBe(`sha=${sha}\nbase=${'b'.repeat(40)}\n`);
  expect(result.stdout.match(/fixture_prepare_called/g)).toHaveLength(2);
});

it('prepare still enforces the owned per-generation continuation bound', () => {
  const result = prepare([1, 2, 3].map(turn => ({ pending: true, turn })));
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('bounded per-generation continuation limit');
});

it('prepare counts a genuine replan - a turn counter that drops - against the attempt bound', () => {
  const result = prepare([2, 1, 2, 1].map(turn => ({ pending: true, turn })));
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('bounded attempt continuation limit');
  expect(result.stdout).toContain('replanned: generation 2');
});

it('prepare treats an unchanged turn as waiting, never as a replan', () => {
  const result = prepare([
    { pending: true, turn: 1 }, { pending: true, turn: 1 }, { pending: true, turn: 2 },
    { sha, baseSha: 'b'.repeat(40) },
  ]);
  expect(result.status, result.stderr).toBe(0);
  expect(result.output).toBe(`sha=${sha}\nbase=${'b'.repeat(40)}\n`);
  expect(result.stdout).not.toContain('replanned');
});

it('prepare waits out a stuck turn-0 job instead of burning the continuation budget', () => {
  // Regression for the 2026-12-24 dispatched-repair failure (run 51671261664):
  // the durable phase job sat queued, every status read reported turn 0, and
  // the old loop counted each read as a fresh replan until the attempt bound
  // killed the prepare after ~30 seconds without the planner running once.
  // Ten stuck reads at MAX_TURNS=2 x MAX_GENERATIONS=2 must now simply wait
  // (one recorded sleep per pass) and the prepare must still complete.
  const result = prepare([
    ...Array.from({ length: 10 }, () => ({ pending: true, turn: 0 })),
    { sha, baseSha: 'b'.repeat(40) },
  ]);
  expect(result.status, result.stderr).toBe(0);
  expect(result.output).toBe(`sha=${sha}\nbase=${'b'.repeat(40)}\n`);
  expect(result.stdout).not.toContain('replanned');
  expect(result.stdout.match(/fixture_sleep/g)?.length).toBeGreaterThanOrEqual(10);
});

it('prepare ends a starved job with the deadline verdict, not a planner verdict', () => {
  const result = prepare(Array.from({ length: 10 }, () => ({ pending: true, turn: 0 })), { advancePerCall: 10 });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('PARIS repair wait deadline reached');
  expect(result.stderr).not.toContain('continuation limit');
});
