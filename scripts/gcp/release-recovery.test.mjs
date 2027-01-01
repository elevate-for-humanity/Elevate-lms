import test from 'node:test';
import assert from 'node:assert/strict';
import { recoverObsoleteRelease } from './release-recovery.mjs';
import { RELEASE_REPOSITORY, RELEASE_LOCK_TAG } from './release-coordination.mjs';
const old = 'a'.repeat(40), tip = 'b'.repeat(40), tag = 'c'.repeat(40), otherTag = 'd'.repeat(40);
const runId = 101, token = 'test';
const mutators = ['schema / supabase-migrations','marketing / Deploy and verify Marketing on Google',
  'admin / Deploy and verify Admin on Google','lms / deploy / deploy (lms)','store / Deploy and verify Store on Google',
  'holder-writer-rollback','holder-receipt-protections'];
function fixture({ alreadyDone = false, normalWorks = false, forceWorks = true, extraJob, incomplete = false,
  newOwnerOnDelete = false, refChangedOnSleep = false, head = tip, comparisonStatus = 'ahead' } = {}) {
  let terminal = alreadyDone, lock = tag;
  const calls = [];
  const reply = (data, status = 200) => ({ status, ok: status >= 200 && status < 300, json: async () => data });
  const request = async (url, init) => {
    const path = new URL(url).pathname;
    assert.equal(init.headers.Authorization, 'Bearer ' + token);
    if (path.endsWith('/git/ref/tags/' + RELEASE_LOCK_TAG)) {
      return lock ? reply({ ref: 'refs/tags/' + RELEASE_LOCK_TAG, object: { type: 'tag', sha: lock } }) : reply({}, 404);
    }
    if (path.endsWith('/git/tags/' + tag) || path.endsWith('/git/tags/' + otherTag)) {
      const replacement = path.endsWith(otherTag);
      const id = replacement ? 202 : runId, pin = replacement ? tip : old;
      return reply({ sha: replacement ? otherTag : tag, tag: RELEASE_LOCK_TAG, object: { type: 'commit', sha: pin },
        message: 'elevate-production-release-lock:v1:' + pin + ':' + id + ':1' });
    }
    if (path.endsWith('/git/ref/heads/main')) return reply({ object: { sha: head } });
    if (path.includes('/compare/')) return reply({ status: comparisonStatus, merge_base_commit: { sha: old } });
    if (path.endsWith('/actions/runs/' + runId)) return reply({
      id: runId, run_attempt: 1, path: '.github/workflows/release-approved-google-web.yml', event: 'workflow_dispatch',
      head_branch: 'main', head_repository: { full_name: RELEASE_REPOSITORY },
      status: terminal ? 'completed' : 'pending', conclusion: terminal ? 'cancelled' : null,
    });
    if (path.endsWith('/attempts/1/jobs')) {
      const jobs = mutators.map(name => ({ name, status: 'completed' }));
      jobs.push({ name: 'store / acceptance / Full portal authenticated persistence and responsive design',
        status: terminal ? 'completed' : 'in_progress' });
      if (extraJob) jobs.push(extraJob);
      return reply({ total_count: jobs.length + (incomplete ? 1 : 0), jobs });
    }
    if (path.endsWith('/cancel')) { calls.push('cancel'); if (normalWorks) terminal = true; return reply(null, 202); }
    if (path.endsWith('/force-cancel')) { calls.push('force-cancel'); if (forceWorks) terminal = true; return reply(null, 202); }
    throw Error('Unexpected request: ' + path);
  };
  const deleteTag = async sha => {
    calls.push('delete');
    assert.equal(sha, tag);
    assert.equal(terminal, true);
    if (newOwnerOnDelete) { lock = otherTag; throw Error('stale lease'); }
    lock = null;
  };
  return { calls, opts: { token, runId, expectedSha: old, request, sleep: async () => {
    if (refChangedOnSleep) lock = otherTag;
  }, deleteTag, normalPolls: 1, forcePolls: 1, pollMs: 0 } };
}
test('ordinary cancellation ends all jobs before an exact lock deletion', async () => {
  const f = fixture({ normalWorks: true });
  const result = await recoverObsoleteRelease(f.opts);
  assert.equal(result.status, 'terminated_unlocked'); assert.equal(result.conclusion, 'cancelled');
  assert.deepEqual(f.calls, ['cancel', 'delete']);
});
test('force-cancel escalates only when normal cancellation cannot end the safe tail', async () => {
  const f = fixture();
  const result = await recoverObsoleteRelease(f.opts);
  assert.equal(result.status, 'terminated_unlocked'); assert.equal(result.completedJobs, 8);
  assert.deepEqual(f.calls, ['cancel', 'force-cancel', 'delete']);
});
test('unconfirmed termination never unlocks production', async () => {
  const f = fixture({ forceWorks: false });
  await assert.rejects(recoverObsoleteRelease(f.opts), /TERMINATION_UNCONFIRMED/);
  assert.deepEqual(f.calls, ['cancel', 'force-cancel']);
});
test('already completed run can safely reconcile lock without cancelling', async () => {
  const f = fixture({ alreadyDone: true });
  assert.equal((await recoverObsoleteRelease(f.opts)).status, 'terminated_unlocked');
  assert.deepEqual(f.calls, ['delete']);
});
test('active unexpected job blocks cancellation and lock deletion', async () => {
  const f = fixture({ extraJob: { name: 'schema / unexpected writer', status: 'in_progress' } });
  await assert.rejects(recoverObsoleteRelease(f.opts), /UNSAFE_ACTIVE_JOB/);
  assert.deepEqual(f.calls, []);
});
test('incomplete inventory and current or unrelated revision fail closed', async () => {
  for (const [params, error] of [[{ incomplete: true }, /INCOMPLETE_JOB/], [{ head: old }, /NOT_SUPERSEDED/],
    [{ comparisonStatus: 'diverged' }, /NOT_ANCESTOR/]]) {
    const f = fixture(params);
    await assert.rejects(recoverObsoleteRelease(f.opts), error);
    assert.deepEqual(f.calls, []);
  }
});
test('a changed lock before force cancel blocks escalation and deletion', async () => {
  const f = fixture({ refChangedOnSleep: true });
  await assert.rejects(recoverObsoleteRelease(f.opts), /LOCK_CHANGED/);
  assert.deepEqual(f.calls, ['cancel']);
});
test('atomic stale lease never erases a new release owner', async () => {
  const f = fixture({ normalWorks: true, newOwnerOnDelete: true });
  assert.equal((await recoverObsoleteRelease(f.opts)).status, 'terminated_new_owner_preserved');
  assert.deepEqual(f.calls, ['cancel', 'delete']);
});
test('explicit wrong run or wrong pinned SHA blocks recovery', async () => {
  for (const override of [{ runId: 202 }, { expectedSha: tip }]) {
    const f = fixture();
    await assert.rejects(recoverObsoleteRelease({ ...f.opts, ...override }), /LOCK_OWNER_MISMATCH/);
    assert.deepEqual(f.calls, []);
  }
});
