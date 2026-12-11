import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';

// Exercise the real expiry path without opening a database or dispatching work.
const source = await readFile(new URL('../../lib/devstudio/os/task-runner.ts', import.meta.url), 'utf8');
const fn = source.slice(source.indexOf('export async function recoverStaleAiTasks')).replace(/^export /, '');
const taskId = '00000000-0000-4000-8000-000000000010';
const actor = '00000000-0000-4000-8000-000000000011';
const repairId = '00000000-0000-4000-8000-000000000012';
const jobId = '00000000-0000-4000-8000-000000000013';
const buildId = '00000000-0000-4000-8000-000000000014';
const courseId = '00000000-0000-4000-8000-000000000015';
const old = '2026-01-01T12:00:00.000Z';

function fixture({ course = false, missing = false, mismatch = false, moved = false,
  failRead = false, status = 'running', paused = false, stale = true, historical = false, receipt } = {}) {
  const task = {
    id: taskId, user_id: actor, status: 'running', started_at: old,
    updated_at: stale ? old : new Date().toISOString(), attempts: 1, execution_token: 'token',
    tool_name: course ? 'courses.generate' : 'studio.engineering.execute',
    tool_output: receipt ?? (course ? { jobId, buildId, courseId } : { repairId }),
  };
  const operator = mismatch ? 'another-actor' : actor;
  const ledgers = {
    paris_code_repairs: { id: repairId, actor_id: operator, status, release_sha: historical ? null : 'a'.repeat(40) },
    ultimate_build_jobs: { id: jobId, build_id: buildId, job_type: 'course_build', status, payload: { requestedBy: operator } },
    ultimate_course_builds: { id: buildId, course_id: courseId, status: 'running', ownerPaused: paused },
  };
  const notes = [], projected = [], reads = [], updates = [];
  const recover = new Function('engineeringRequestKey', 'isOpenHandsManagedTask', 'reconcileStudioRunFromTask', 'appendTaskLog',
    stripTypeScriptTypes(fn) + '\nreturn recoverStaleAiTasks;'
  )(() => 'fixture-key', () => false, async (_db, row) => projected.push(row.status),
    async (_db, _id, note) => notes.push(note));
  let scans = 0;
  const db = { from(table) {
    const filters = {};
    let patch;
    const q = {
      select() { return q; }, lt() { return q; }, order() { return q; }, or() { return q; },
      eq(k, v) { filters[k] = v; return q; }, is(k, v) { filters[k] = v; return q; },
      limit: async () => ({ data: ++scans === 1 ? [] : [{ ...task }] }),
      update(p) { assert.equal(table, 'ai_tasks'); patch = p; return q; },
      async maybeSingle() {
        const row = table === 'ai_tasks' ? task : ledgers[table];
        assert.ok(row, 'Unexpected ledger ' + table);
        if (table !== 'ai_tasks') {
          reads.push(table);
          if (failRead) return { error: new Error('private ledger data') };
          if (missing) return { data: null };
        } else if (moved) task.updated_at = new Date().toISOString();
        const match = Object.entries(filters).every(([field, value]) => {
          const actual = field.split(/->>?/).reduce((obj, key) => obj?.[key], row);
          return (actual ?? null) === value;
        });
        if (!match) return { data: null };
        if (patch) { updates.push(patch); Object.assign(task, patch); }
        return { data: row };
      },
    };
    return q;
  } };
  return { run: () => recover(db), task, reads, notes, projected, updates };
}

test('defer an owned PARIS receipt to its certification controller, even when terminal', async () => {
  for (const status of ['queued', 'dispatched', 'validating', 'verifying', 'blocked', 'verified']) {
    const f = fixture({ status });
    assert.equal(await f.run(), 0);
    assert.deepEqual(f.reads, ['paris_code_repairs']);
    assert.equal(f.task.status, 'running');
    assert.equal(f.task.attempts, 1);
    assert.equal(f.task.tool_output.repairId, repairId);
    assert.deepEqual(f.projected, []);
    assert.ok(f.task.dispatch_recovery_checked_at);
  }
});

test('a historical closeout without a release remains blocked', async () => {
  const f = fixture({ status: 'verified', historical: true });
  assert.equal(await f.run(), 1);
  assert.equal(f.task.status, 'blocked');
  assert.match(f.task.error_message, /RECEIPT_UNVERIFIED/);
});

test('queued and running CourseBuilder jobs outlive a six-hour Studio timer', async () => {
  for (const status of ['queued', 'running']) {
    const f = fixture({ course: true, status });
    assert.equal(await f.run(), 0);
    assert.equal(f.task.status, 'running');
    assert.deepEqual(f.reads.sort(), ['ultimate_build_jobs', 'ultimate_course_builds']);
    assert.ok(f.task.dispatch_recovery_checked_at);
  }
});

test('ambiguous, missing or foreign receipts require review without a replay or a success claim', async () => {
  for (const course of [true, false]) {
    for (const reason of [{ missing: true }, { mismatch: true }, { receipt: { jobId: 'invalid', repairId: 'invalid' } }]) {
      const f = fixture({ course, ...reason });
      const before = structuredClone(f.task.tool_output);
      assert.equal(await f.run(), 1);
      assert.equal(f.task.status, 'blocked');
      assert.match(f.task.error_message, /RECEIPT_UNVERIFIED/);
      assert.deepEqual(f.task.tool_output, before);
      assert.equal(f.task.attempts, 1);
      assert.deepEqual(f.projected, ['blocked']);
      assert.equal(f.notes.length, 1);
    }
  }
});

test('a failed, paused or completed worker job alone never certifies an entire course', async () => {
  for (const options of [{ status: 'failed' }, { paused: true }, { status: 'completed' }]) {
    const f = fixture({ course: true, ...options });
    assert.equal(await f.run(), 1);
    assert.equal(f.task.status, 'blocked');
    assert.match(f.task.error_message, /COURSE_/);
    assert.doesNotMatch(f.task.error_message, /runtime limit/);
    assert.deepEqual(f.projected, ['blocked']);
  }
});

test('a fresh update or a concurrent receipt prevents stale closure', async () => {
  for (const options of [{ stale: false }, { moved: true }]) {
    const f = fixture({ missing: true, ...options });
    assert.equal(await f.run(), 0);
    assert.equal(f.task.status, 'running');
    assert.deepEqual(f.updates, []);
    assert.deepEqual(f.projected, []);
  }
});

test('temporary lookup failure is isolated, never treated as a missing receipt', async () => {
  const f = fixture({ failRead: true });
  await assert.rejects(f.run(), error => error instanceof AggregateError &&
    !String(error.errors[0]).includes('private ledger data'));
  assert.equal(f.task.status, 'running');
  assert.deepEqual(f.updates, []);
});
