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

// The second half of this file used to extract and exercise the
// 'Stage the PARIS patch' step from paris-code-repair.yml. That step —
// the old workflow handoff — was retired on Dec 26, 2026 (owner
// directive): the workflow is a monitor tick only and stages nothing.
// The prepare-step regression tests were removed with the machinery
// they tested; the retirement receipt checks above are what remain.
