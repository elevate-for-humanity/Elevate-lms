import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { attestApprenticeshipCleanupOwner } from './exact-apprenticeship-cleanup-owner.mjs';

const source = readFileSync(new URL('./provision-apprenticeship-e2e.mjs', import.meta.url), 'utf8');
const cleanup = source.slice(source.indexOf('async function cleanup() {'));

test('a missing cleanup state never reports successful teardown', () => {
  assert.match(cleanup, /QA cleanup state missing/);
  assert.doesNotMatch(cleanup, /No QA E2E state file found; nothing to clean up/);
});
test('historical attendance and wage obligations block destructive cleanup', () => {
  assert.match(cleanup, /host_shop_attendance_records/);
  assert.match(cleanup, /apprenticeship_wage_obligations/);
  assert.match(cleanup, /QA cleanup retention review required/);
});
test('cleanup validates exact fixture identity and shop ownership', async () => {
  const runId = '123-1-4';
  await assert.rejects(attestApprenticeshipCleanupOwner({
    state: { runId, marker: 'qa-e2e-123-1-3' }, expectedRunId: runId,
    getUser: () => assert.fail('a foreign receipt must stop before the first Auth lookup'),
  }), /exact execution/);
  assert.match(cleanup, /attestApprenticeshipCleanupOwner\(\{\s*state,\s*expectedRunId: runId,/);
  const firstDelete = cleanup.indexOf('.delete()');
  assert.ok(firstDelete > 0 && cleanup.slice(0, firstDelete).includes('await attestOwnership()'));
  assert.match(cleanup, /QA cleanup rejected non-fixture shop/);
});
test('cleanup propagates errors and verifies database and Auth teardown', () => {
  assert.match(cleanup, /QA cleanup incomplete:/);
  assert.match(cleanup, /getUserById/);
  assert.match(cleanup, /QA Auth identity remains active/);
  assert.doesNotMatch(cleanup, /console\.error\(`soft-delete auth user/);
});

test('interrupted host-shop checkpoint recovers shared ID and verifies removal', () => {
  assert.match(cleanup, /const recoveredHostShopId = hostShopId \|\| shopId/);
  assert.match(cleanup, /QA cleanup host shop checkpoint disagrees/);
  assert.match(cleanup, /QA cleanup rejected non-fixture host shop/);
  assert.match(cleanup, /\['host_shops', recoveredHostShopId\]/);
});
