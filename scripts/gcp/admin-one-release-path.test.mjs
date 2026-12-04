import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const at = p => readFileSync(new URL(p, import.meta.url), 'utf8');

test('only the existing reviewed controller owns the reusable Admin deployment', () => {
  const admin = at('../../.github/workflows/deploy-admin.yml');
  const controller = at('../../.github/workflows/release-approved-google-web.yml');
  const ci = at('../../.github/workflows/ci.yml');
  const triggers = admin.slice(admin.indexOf('\non:'), admin.indexOf('\npermissions:'));
  assert.match(triggers, /\n  workflow_call:/);
  assert.doesNotMatch(triggers,/workflow_dispatch:/);
  assert.doesNotMatch(triggers, /\n  push:/);
  assert.doesNotMatch(admin, /\n  dispatch:|google-admin-dispatch-main/);
  for (const file of ['deploy-google-marketing-trigger.yml','deploy-google-lms-trigger.yml','deploy-google-store-runtime.yml']) {
    const workflow=at('../../.github/workflows/'+file);
    const trigger=workflow.slice(workflow.indexOf('\non:'),workflow.indexOf('\npermissions:'));
    assert.doesNotMatch(trigger,/\n  push:/);
    assert.doesNotMatch(workflow,/\n  dispatch:/);
    assert.match(trigger,/\n  workflow_call:/);
    assert.doesNotMatch(trigger,/workflow_dispatch:/);
  }
  assert.match(ci, /push:\s*\n\s*branches: \[main,/);
  assert.match(controller, /workflow_run:\s*\n\s*workflows: \[CI\]\s*\n\s*types: \[completed\]/);
  assert.match(controller, /release:\s*\n\s*needs: \[schema\]/);
  assert.match(controller, /uses: \.\/\.github\/workflows\/deploy-admin\.yml/);
  assert.match(admin, /require-approved-web-child\.mjs/);
  assert.match(admin, /requireExactLmsCI/);
  assert.match(admin, /waitForReviewedSchemaRelease/);
  assert.match(admin, /needs: release-admission/);
  assert.match(admin, /GOOGLE_RELEASE_HOLD != 'true'/);
});
