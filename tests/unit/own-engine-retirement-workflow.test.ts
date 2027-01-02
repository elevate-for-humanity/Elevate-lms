import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

const workflow = readFileSync('.github/workflows/verify-paris-production-authorization.yml', 'utf8');
const step = workflow.slice(workflow.indexOf('- name: Verify retired-provider retirement on the serving revision'));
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
  expect(result.stderr).toContain('OWN_ENGINE_RETIREMENT_UNVERIFIED');
});

it('the actual production workflow retains exact release matching', () => {
  const result = execute({ ...retired, commit: 'b'.repeat(40) });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('OWN_ENGINE_DIAGNOSTIC_LIVE_REVISION_MISMATCH');
});

// Regression for run 53294740459 (Jan 2, 2027): this workflow runs from
// main but verifies the SERVING revision, which still answered only the
// pre-rename phase name 'openhands-auth-diagnostic' and returned HTTP 400
// 'Unsupported phase' for 'own-engine-auth-diagnostic'. The step must fall
// back to the legacy phase name on HTTP 400 only, with every receipt
// assertion unchanged; any other HTTP status must fail immediately.
function executePhaseAware(payload: unknown, failures: Record<string, number>) {
  const fixture =
    `import io,json,urllib.request,urllib.error\nclass FixtureResponse(io.StringIO):\n    status=200\n` +
    `FAIL=${JSON.stringify(failures)}\n` +
    `def _open(req,*args,**kwargs):\n` +
    `    data=req.data.decode() if getattr(req,'data',None) else ''\n` +
    `    for sub,code in FAIL.items():\n` +
    `        if sub in data: raise urllib.error.HTTPError('fixture',code,'err',{},None)\n` +
    `    return FixtureResponse(${JSON.stringify(JSON.stringify(payload))})\n` +
    `urllib.request.urlopen=_open\n`;
  return spawnSync('python3', ['-c', fixture + source], {
    encoding: 'utf8', env: { ...process.env, PARIS_ID_TOKEN: 'fixture-identity', EXPECTED_SHA: sha },
  });
}

it('falls back to the legacy phase name when the serving revision predates the rename', () => {
  const result = executePhaseAware(retired, { 'own-engine-auth-diagnostic': 400 });
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ type: 'openhands_retirement', status: 'retired' });
});

it('still fully asserts the receipt obtained through the legacy phase name', () => {
  const result = executePhaseAware({ ...retired, retired: false }, { 'own-engine-auth-diagnostic': 400 });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('OWN_ENGINE_RETIREMENT_UNVERIFIED');
});

it('fails when neither phase name is supported by the serving revision', () => {
  const result = executePhaseAware(retired, { 'own-engine-auth-diagnostic': 400, 'openhands-auth-diagnostic': 400 });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('OWN_ENGINE_RUNTIME_DIAGNOSTIC_HTTP_FAILURE');
});

it('does not fall back on an authorization failure', () => {
  const result = executePhaseAware(retired, { 'own-engine-auth-diagnostic': 401 });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('OWN_ENGINE_RUNTIME_DIAGNOSTIC_HTTP_FAILURE');
});

// The second half of this file used to extract and exercise the
// 'Stage the PARIS patch' step from paris-code-repair.yml. That step —
// the old workflow handoff — was retired on Dec 26, 2026 (owner
// directive): the workflow is a monitor tick only and stages nothing.
// The prepare-step regression tests were removed with the machinery
// they tested; the retirement receipt checks above are what remain.
