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
const prepareMatch = prepareStep.match(/python - <<'PY'\n([\s\S]*?)\n          PY/);
if (!prepareMatch) throw Error('Prepare Python step not found');
const prepareSource = prepareMatch[1].replace(/^          /gm, '');

function prepare(receipts: unknown[]) {
  const directory = mkdtempSync(join(tmpdir(), 'retired-provider-regression-'));
  const output = join(directory, 'output');
  const fixture = `import io,json,urllib.request,time\n` +
    `receipts=json.loads(${JSON.stringify(JSON.stringify(receipts))})\n` +
    `def response(request,**kwargs):\n` +
    `    if 'identity.fixture' in request.full_url: return io.StringIO(json.dumps({'value':'fixture.identity.token'}))\n` +
    `    print('fixture_prepare_called',flush=True)\n` +
    `    return io.StringIO(json.dumps(receipts.pop(0)))\n` +
    `urllib.request.urlopen=response\n` +
    `def no_provider_sleep(*args): raise Exception('Unexpected retired provider polling')\n` +
    `time.sleep=no_provider_sleep\n`;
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
  expect(result.stderr).not.toContain('Unexpected retired provider polling');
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

it('prepare still enforces the owned attempt bound across replans', () => {
  const result = prepare(Array.from({ length: 5 }, () => ({ pending: true, turn: 1 })));
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('bounded attempt continuation limit');
});
