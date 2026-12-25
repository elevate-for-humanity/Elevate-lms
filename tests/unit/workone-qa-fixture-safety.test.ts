// @vitest-environment node
import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { workoneFixtureEmail } from '../e2e/helpers/workone-qa-fixture';

it('uses the isolated provisioner run marker, not an arbitrary participant', () => {
  expect(workoneFixtureEmail({ QA_PORTAL_E2E_RUN_ID: '123-1-4' }))
    .toBe('qa-portal-e2e-123-1-4-participant@qa.invalid');
  expect(() => workoneFixtureEmail({})).toThrow(/fictional WorkOne QA participant/);
});
it('production fails closed without an explicitly bound fictional record', () => {
  const production = { PORTAL_E2E_SECRET_SCOPE: 'production', QA_PORTAL_E2E_RUN_ID: '123-1-4' };
  expect(() => workoneFixtureEmail(production)).toThrow(/fictional WorkOne QA participant/);
  expect(() => workoneFixtureEmail({ ...production, E2E_WORKONE_PARTICIPANT_EMAIL: 'real@example.com' })).toThrow();
  expect(workoneFixtureEmail({ ...production, E2E_WORKONE_PARTICIPANT_EMAIL: '  WORKONE-FIXTURE@QA.INVALID ' }))
    .toBe('workone-fixture@qa.invalid');
});
it('both record routes filter before opening a unique exact fixture and production captures remain off', () => {
  const source = readFileSync('tests/e2e/workone-journey.spec.ts', 'utf8');
  expect(source).toContain('/workforce/participants?q=\${encodeURIComponent(fixtureEmail)}');
  expect(source).toContain('/case-manager/participants?q=\${encodeURIComponent(fixtureEmail)}');
  expect(source.match(/name: fixtureEmail, exact: true/g)).toHaveLength(2);
  expect(source).toContain('await expect(fixtureRow).toHaveCount(1)');
  expect(source).toContain('await expect(fixtureLink).toHaveCount(1)');
  expect(source).not.toContain('firstParticipant.click()');
  expect(source).not.toContain("getByRole('link', { name: 'View' }).first().click()");
  expect(source).toContain("test.use({ screenshot: 'off', trace: 'off', video: 'off' })");
  expect(source).toContain('if (!PRODUCTION && process.env.QA_PORTAL_E2E_RUN_ID)');
});
