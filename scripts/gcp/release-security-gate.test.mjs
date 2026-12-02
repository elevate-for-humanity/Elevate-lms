import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = name => readFileSync(new URL('../../.github/workflows/' + name, import.meta.url), 'utf8');
const requiredAudit = 'pnpm audit --audit-level high';

test('required CI gate fails when its dependency security audit fails', () => {
  const ci = workflow('ci.yml');
  // Match the exact audit step, not a documentation comment or another workflow.
  assert.match(ci, /  preflight:[\s\S]*?      - name: Require dependency security audit for protected CI\n        if: \$\{\{ !cancelled\(\) && steps\.dependencies\.outcome == 'success' \}\}\n        run: pnpm audit --audit-level high\n/);
  assert.match(ci, /  ci-gate:[\s\S]*?needs: \[preflight,/);
  assert.ok(ci.includes('test "${{ needs.preflight.result }}" = "success"'));
});

test('Marketing and Admin build admission independently audit the locked dependencies before images are built', () => {
  const marketing = workflow('deploy-google-marketing-trigger.yml');
  const admin = workflow('deploy-admin.yml');
  assert.match(marketing, /pnpm install --frozen-lockfile --strict-peer-dependencies=false\n          pnpm audit --audit-level high\n          pnpm run typecheck:marketing/);
  assert.match(admin, /      - name: Require dependency security audit before Admin image build\n        run: pnpm audit --audit-level high\n/);
  assert.ok(marketing.indexOf(requiredAudit) < marketing.indexOf('      - name: Build Marketing image'));
  assert.ok(admin.indexOf(requiredAudit) < admin.indexOf('      - name: Build the Admin image'));
  assert.match(marketing, /  deploy:\n[\s\S]*?needs: build-marketing/);
  assert.match(admin, /  deploy[^\n]*:\n[\s\S]*?needs: build-admin/);
});

test('LMS admission continues to require exact-main CI before building', () => {
  const lms = workflow('deploy-google-lms-trigger.yml');
  assert.match(lms, /  ci-required:[\s\S]*?run: node scripts\/gcp\/require-exact-lms-ci\.mjs/);
  assert.match(lms, /  build:\n    needs: \[validate, ci-required\]/);
});
