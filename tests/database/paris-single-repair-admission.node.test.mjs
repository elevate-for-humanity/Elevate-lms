import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { evidenceCheckpoint } from '../../lib/ai/runtime/completion-evidence-checkpoint.mjs';

const sha = 'a'.repeat(40);
const fixture = new URL('./fixtures/paris-single-repair-admission.sql', import.meta.url);
const migrations = [
  '20261014213500_paris_code_repair.sql',
  '20261014214500_paris_code_repair_bounded_retry.sql',
  '20261125221500_paris_verified_github_app_recovery_retry.sql',
  '20261204115500_version_paris_repair_ledger.sql',
  '20261215190000_paris_single_repair_admission.sql',
];
const functions = [
  'authorize_paris_repair_admission_v1(uuid,uuid,uuid,bigint,integer,timestamptz,text)',
  'load_open_paris_repair_admission_v1()',
  'claim_paris_repair_dispatch_v1(uuid,bigint,integer,uuid,bigint,integer,jsonb)',
  'bind_paris_repair_dispatch_v1(uuid,uuid,bigint,integer,text,jsonb)',
  'check_paris_repair_admission_v1(uuid,uuid,uuid,bigint,integer,text)',
  'claim_paris_repair_worker_v1(uuid,uuid,uuid,bigint,integer,text)',
  'revoke_paris_repair_admission_v1(uuid,uuid)',
  'settle_paris_repair_admission_v1(uuid,bigint,bigint)',
];

// Never fall back to DATABASE_URL, application secrets, or a remote server.
function isolatedAddress() {
  const value = process.env.PARIS_ADMISSION_TEST_DATABASE_URL;
  assert.ok(value, 'PARIS_ADMISSION_TEST_DATABASE_URL must name the disposable test database');
  const address = new URL(value);
  assert.ok(['postgres:', 'postgresql:'].includes(address.protocol));
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(address.hostname), 'Only loopback PostgreSQL is permitted');
  assert.equal(address.pathname, '/paris_admission_regression');
  assert.equal(address.search, '', 'Connection query overrides are forbidden');
  assert.equal(address.hash, '');
  return address.href;
}

test('single-repair admission contracts and real PostgreSQL races', { timeout: 90_000 }, async t => {
  const address = isolatedAddress();
  const open = async (name, service = true) => {
    const client = new pg.Client({ connectionString: address,
      connectionTimeoutMillis: 5_000, query_timeout: 10_000,
      application_name: `paris_admission_regression_${name}` });
    await client.connect();
    try {
      if (service) await client.query('set role paris_admission_regression_service');
      await client.query("set statement_timeout='8s'; set lock_timeout='6s'");
      client.testPid = (await client.query('select pg_backend_pid() pid')).rows[0].pid;
      return client;
    } catch (error) { await client.end(); throw error; }
  };
  const db = await open('fixture', false);
  let service;
  const result = async (client, sql, values = []) => (await client.query(sql, values)).rows[0].result;
  const grant = (client, f, overrides = {}) => result(client,
    'select public.authorize_paris_repair_admission_v1($1,$2,$3,$4,$5,$6,$7) result',
    [overrides.id ?? f.admissionId, f.repairId, overrides.actor ?? f.actorId,
      overrides.revision ?? f.expectedRevision ?? 0, overrides.attempt ?? f.expectedAttempt ?? 0, new Date(Date.now() + 30 * 60_000), sha]);
  const evidence = { verified: true, kind: 'workflow', runId: 51, runAttempt: 1, sha, mainSha: sha };
  const claim = (client, f, { admissionId = f.admissionId, monitor = 61, source = evidence, repairId = f.repairId,
    revision = f.expectedRevision ?? 0, attempt = f.expectedAttempt ?? 0 } = {}) => result(client,
    'select public.claim_paris_repair_dispatch_v1($1,$2,$3,$4,$5,$6,$7) result',
    [repairId, revision, attempt, admissionId, monitor, 1, source]);
  const revoke = (client, f) => result(client, 'select public.revoke_paris_repair_admission_v1($1,$2) result', [f.admissionId, f.actorId]);
  const repair = f => result(db, 'select to_jsonb(r) result from public.paris_code_repairs r where id=$1', [f.repairId]);
  const admission = f => result(db, 'select to_jsonb(a) result from public.paris_repair_admissions a where id=$1', [f.admissionId]);
  const policy = () => result(db, 'select enabled result from public.paris_autopilot_policy where id=true');
  const courseEvidence = async f => ({ verified: true, kind: 'course-job', mainSha: sha,
    job: await result(db, 'select to_jsonb(j) result from public.ultimate_build_jobs j where id=$1', [f.jobId]),
    build: await result(db, 'select to_jsonb(b) result from public.ultimate_course_builds b where id=$1', [f.buildId]),
  });
  const reset = async ({ enabled = false, course = false } = {}) => {
    await db.query('truncate public.paris_repair_admissions,public.paris_code_repairs,public.paris_autopilot_policy,public.ultimate_build_jobs,public.ultimate_course_builds,public.profiles,auth.users');
    const f = { actorId: randomUUID(), otherActorId: randomUUID(), repairId: randomUUID(), otherRepairId: randomUUID(), admissionId: randomUUID(), jobId: null };
    await db.query('insert into auth.users values($1),($2)', [f.actorId, f.otherActorId]);
    await db.query("insert into public.profiles values($1,'admin'),($2,'admin')", [f.actorId, f.otherActorId]);
    await db.query('insert into public.paris_autopilot_policy(id,actor_id,enabled) values(true,$1,$2)', [f.actorId, enabled]);
    if (course) {
      f.jobId = randomUUID(); f.buildId = randomUUID();
      await db.query("insert into public.ultimate_course_builds(id,status,profile) values($1,'running','{}')", [f.buildId]);
      await db.query("insert into public.ultimate_build_jobs(id,build_id,job_type,status,monitor) values($1,$2,'quality','failed','{\"enabled\":true}')", [f.jobId, f.buildId]);
    }
    await db.query("insert into public.paris_code_repairs(id,actor_id,fingerprint,goal,source_job_id) values($1,$2,$3,'Correct the independently observed operation.',$4)", [f.repairId, f.actorId, `incident:${f.repairId}`, f.jobId]);
    await db.query("insert into public.paris_code_repairs(id,actor_id,fingerprint,goal) values($1,$2,$3,'Preserve this separate queued repair.')", [f.otherRepairId, f.actorId, `incident:${f.otherRepairId}`]);
    return f;
  };
  const blockedFixture = async () => {
    const f = await reset();
    const checkpoint = { version: 1, branch: 'studio/synthetic-stopped-repair', baseSha: sha, headSha: sha,
      complete: false, writes: 0, commits: [], changedFiles: [], nextTurn: 13,
      observations: ['A completed inspection is preserved.'],
      barredEdits: [{ path: 'lib/synthetic-operation.mjs', reason: 'The rejected edit stays rejected.' }],
      plannerProgressGate: { forcedWriteTurns: 3, verifiedReadPaths: ['lib/synthetic-operation.mjs'] } };
    const errorCode = 'PARIS_PATCH_FAILED: TIME_BUDGET';
    const history = [{ error: errorCode, runId: 49, at: '2026-12-01T12:00:00.000Z' }];
    await db.query("update public.paris_code_repairs set status='blocked',error_code=$2,attempt_count=1,workflow_run_id=49,candidate=$3,attempt_history=$4 where id=$1",
      [f.repairId, errorCode, { kind: 'planner-checkpoint', checkpoint }, JSON.stringify(history)]);
    const before = await repair(f);
    f.expectedRevision = before.ledger_revision; f.expectedAttempt = before.attempt_count;
    const source = { ...evidence, resume: { disposition: 'requeue_eligible', errorCode, checkpoint,
      priorWorker: { id: 49, status: 'completed', conclusion: 'failure', runAttempt: 1, sha } } };
    return { f, before, source };
  };
  // Observe PostgreSQL's actual lock wait. No timing-only assertion decides
  // which transaction wins, and neither query is retried after mutation.
  const waitForBlock = async (blocked, holder) => {
    const deadline = performance.now() + 3_000;
    while (performance.now() < deadline) {
      const waiting = await result(db, 'select $2::integer=any(pg_blocking_pids($1::integer)) result', [blocked.testPid, holder.testPid]);
      if (waiting) return;
      await delay(10);
    }
    assert.fail('Expected a real PostgreSQL lock wait between the two sessions');
  };
  const outcome = promise => promise.then(value => ({ ok: true, value }), error => ({ ok: false, error }));
  const raceClients = async run => {
    const first = await open('first');
    const second = await open('second');
    try { await run(first, second); }
    finally {
      await Promise.allSettled([first.query('rollback'), second.query('rollback')]);
      await Promise.all([first.end(), second.end()]);
    }
  };
  try {
    assert.equal(await result(db, 'select current_database() result'), 'paris_admission_regression');
    assert.equal(await result(db, "select count(*)::integer result from pg_tables where schemaname not in ('pg_catalog','information_schema')"), 0,
      'Refuse a nonempty database; create the disposable database explicitly before this test');
    await db.query(await readFile(fixture, 'utf8'));
    for (const name of migrations) await db.query(await readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8'));
    service = await open('service');

    await t.test('all admission RPCs and rows remain inaccessible to public application roles', async () => {
      const f = await reset();
      for (const role of ['anon', 'authenticated']) {
        for (const signature of functions) {
          assert.equal(await result(db, "select has_function_privilege($1,$2,'execute') result", [role, `public.${signature}`]), false);
        }
        for (const privilege of ['select', 'insert', 'update', 'delete']) {
          assert.equal(await result(db, 'select has_table_privilege($1,$2,$3) result', [role, 'public.paris_repair_admissions', privilege]), false);
        }
        // Test enforcement, not only catalog declarations.
        await db.query(`set role ${role}`);
        try { await assert.rejects(grant(db, f), error => error.code === '42501'); }
        finally { await db.query('reset role'); }
      }
      for (const signature of functions) {
        assert.equal(await result(db, "select has_function_privilege('service_role',$1,'execute') result", [`public.${signature}`]), true);
      }
      assert.equal(await result(db, "select relrowsecurity result from pg_class where oid='public.paris_repair_admissions'::regclass"), true);
    });

    await t.test('approval requires the current exact owner and never enables the global policy', async () => {
      const f = await reset();
      await assert.rejects(grant(service, f, { actor: f.otherActorId }), /PARIS_ADMISSION_OWNER_REQUIRED/);
      const a = await grant(service, f);
      assert.equal(a.repair_id, f.repairId);
      assert.equal(a.authorized_by, f.actorId);
      assert.equal(a.state, 'approved');
      assert.equal((await grant(service, f)).expires_at, a.expires_at);
      assert.equal(await policy(), false);
      assert.equal((await repair(f)).attempt_count, 0);
      await assert.rejects(claim(service, f, { repairId: f.otherRepairId }), /PARIS_ADMISSION_OWNER_REQUIRED/);
      assert.equal((await repair(f)).attempt_count, 0);
    });

    await t.test('two real concurrent claims emit exactly one dispatch instruction and consume one attempt', async () => {
      const f = await reset(); await grant(service, f);
      await raceClients(async (first, second) => {
        await first.query('begin');
        const winner = await claim(first, f, { monitor: 61 });
        assert.equal(winner.dispatchRequired, true);
        const pending = outcome(claim(second, f, { monitor: 62 }));
        await waitForBlock(second, first);
        await first.query('commit');
        const follower = await pending;
        assert.equal(follower.ok, true);
        assert.equal(follower.value.dispatchRequired, false);
        assert.equal(follower.value.admissionId, winner.admissionId);
      });
      const r = await repair(f); const a = await admission(f);
      assert.equal(r.status, 'dispatched'); assert.equal(r.attempt_count, 1);
      assert.deepEqual(r.attempt_history, []);
      assert.equal(a.dispatch_monitor_run_id, 61);
      assert.equal(await policy(), false);
      assert.equal(await result(db, 'select attempt_count result from public.paris_code_repairs where id=$1', [f.otherRepairId]), 0);
    });

    await t.test('revocation winning the lock prevents a waiting claim from dispatching', async () => {
      const f = await reset(); await grant(service, f);
      await raceClients(async (first, second) => {
        await first.query('begin'); await revoke(first, f);
        const pending = outcome(claim(second, f));
        await waitForBlock(second, first); await first.query('commit');
        const blocked = await pending;
        assert.equal(blocked.ok, true); assert.equal(blocked.value.dispatchRequired, false);
      });
      assert.equal((await repair(f)).status, 'queued'); assert.equal((await repair(f)).attempt_count, 0);
      assert.equal((await admission(f)).state, 'revoked');
      assert.equal((await grant(service, { ...f, admissionId: randomUUID() })).state, 'approved');
    });

    await t.test('claim winning the lock retains the revoked active reservation and denies execution', async () => {
      const f = await reset(); await grant(service, f);
      await raceClients(async (first, second) => {
        await first.query('begin'); await claim(first, f);
        const pending = outcome(revoke(second, f));
        await waitForBlock(second, first); await first.query('commit');
        assert.equal((await pending).ok, true);
      });
      const a = await admission(f);
      assert.equal(a.state, 'active'); assert.ok(a.revoked_at); assert.equal(a.closed_at, null);
      assert.equal((await repair(f)).attempt_count, 1);
      await assert.rejects(result(service, 'select public.check_paris_repair_admission_v1($1,$2,$3,$4,$5,$6) result',
        [f.repairId, null, null, null, null, null]), /PARIS_ADMISSION_NOT_AUTHORIZED/);
      await assert.rejects(grant(service, { ...f, repairId: f.otherRepairId, admissionId: randomUUID() }), /PARIS_REPAIR_IN_PROGRESS|PARIS_ADMISSION_ALREADY_OPEN/);
    });

    await t.test('a committed pause defeats a normal claimant that read an earlier enabled policy', async () => {
      const f = await reset({ enabled: true });
      await raceClients(async (first, second) => {
        await first.query('begin');
        await first.query('update public.paris_autopilot_policy set enabled=false where id=true');
        const pending = outcome(claim(second, f, { admissionId: null, source: null }));
        await waitForBlock(second, first); await first.query('commit');
        const blocked = await pending;
        assert.equal(blocked.ok, true); assert.equal(blocked.value, null);
      });
      assert.equal(await policy(), false); assert.equal((await repair(f)).attempt_count, 0);
      assert.equal((await repair(f)).status, 'queued');
    });

    await t.test('normal mode cannot borrow another administrator\'s queued repair', async () => {
      const f = await reset({ enabled: true });
      await db.query('update public.paris_code_repairs set actor_id=$2 where id=$1', [f.repairId, f.otherActorId]);
      const current = await repair(f);
      await assert.rejects(claim(service, f, { admissionId: null, source: null, revision: current.ledger_revision }),
        /PARIS_AUTOPILOT_OWNER_AUTHORITY_REQUIRED/);
      assert.equal((await repair(f)).status, 'queued'); assert.equal((await repair(f)).attempt_count, 0);
      assert.equal(await policy(), true);
    });

    await t.test('a current-owner transfer invalidates a waiting normal claim under the policy lock', async () => {
      const f = await reset({ enabled: true });
      await raceClients(async (first, second) => {
        await first.query('begin');
        await first.query('update public.paris_autopilot_policy set actor_id=$1 where id=true', [f.otherActorId]);
        const pending = outcome(claim(second, f, { admissionId: null, source: null }));
        await waitForBlock(second, first); await first.query('commit');
        const denied = await pending;
        assert.equal(denied.ok, false);
        assert.match(denied.error.message, /PARIS_AUTOPILOT_OWNER_AUTHORITY_REQUIRED/);
      });
      assert.equal((await repair(f)).actor_id, f.actorId);
      assert.equal((await repair(f)).status, 'queued'); assert.equal((await repair(f)).attempt_count, 0);
    });

    await t.test('a normal claim already holding the policy lock linearizes before pause and cannot admit a second repair', async () => {
      const f = await reset({ enabled: true });
      await raceClients(async (first, second) => {
        await first.query('begin');
        assert.equal((await claim(first, f, { admissionId: null, source: null })).dispatchRequired, true);
        const pending = outcome(second.query('update public.paris_autopilot_policy set enabled=false where id=true'));
        await waitForBlock(second, first); await first.query('commit');
        assert.equal((await pending).ok, true);
      });
      assert.equal((await repair(f)).attempt_count, 1); assert.equal(await policy(), false);
      assert.equal(await claim(service, f, { admissionId: null, source: null, repairId: f.otherRepairId }), null);
    });

    await t.test('lost claim responses remain observation-only without incrementing or replacing dispatch identity', async () => {
      const f = await reset(); await grant(service, f);
      await claim(service, f); // Deliberately discard the caller's dispatch result.
      const before = await admission(f);
      for (const monitor of [62, 63]) assert.equal((await claim(service, f, { monitor })).dispatchRequired, false);
      const after = await admission(f);
      assert.equal(after.dispatch_nonce, before.dispatch_nonce);
      assert.equal(after.dispatch_monitor_run_id, before.dispatch_monitor_run_id);
      assert.equal((await repair(f)).attempt_count, 1);
    });

    await t.test('unconsumed expiry can be explicitly reapproved while active expiry does not restart the attempt', async () => {
      const f = await reset(); await grant(service, f);
      await db.query("update public.paris_repair_admissions set authorized_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' where id=$1", [f.admissionId]);
      assert.equal((await admission(f)).state, 'approved');
      const next = { ...f, admissionId: randomUUID() };
      await grant(service, next); // No load/monitor call may be required to expire the old request.
      assert.equal((await admission(f)).state, 'expired'); assert.equal((await repair(f)).attempt_count, 0);
      await claim(service, next);
      await db.query("update public.paris_repair_admissions set authorized_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' where id=$1", [next.admissionId]);
      assert.equal((await result(service, 'select public.load_open_paris_repair_admission_v1() result')).state, 'active');
      assert.equal((await claim(service, next)).dispatchRequired, false);
      assert.equal((await repair(f)).attempt_count, 1);
    });

    await t.test('replaying the same expired approval ID never renews or replaces the receipt', async () => {
      const f = await reset(); await grant(service, f);
      await db.query("update public.paris_repair_admissions set authorized_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' where id=$1", [f.admissionId]);
      const before = await admission(f);
      const same = await grant(service, f);
      assert.equal(same.id, before.id); assert.equal(same.state, 'expired');
      assert.equal(same.expires_at, before.expires_at); assert.equal(same.dispatch_nonce, before.dispatch_nonce);
      assert.equal(await result(db, 'select count(*)::integer result from public.paris_repair_admissions'), 1);
      assert.equal((await repair(f)).attempt_count, 0);
    });

    await t.test('an approval expiring while a claim waits for ownership locks cannot dispatch', async () => {
      const f = await reset(); await grant(service, f);
      await raceClients(async (first, second) => {
        await first.query('begin');
        await first.query('select id from public.paris_autopilot_policy where id=true for update');
        await first.query("update public.paris_repair_admissions set authorized_at=clock_timestamp()-interval '1 minute',expires_at=clock_timestamp()+interval '250 milliseconds' where id=$1", [f.admissionId]);
        const pending = outcome(claim(second, f));
        await waitForBlock(second, first);
        const deadline = performance.now() + 2_000;
        let expired = false;
        while (!expired && performance.now() < deadline) {
          expired = await result(first, 'select clock_timestamp()>expires_at result from public.paris_repair_admissions where id=$1', [f.admissionId]);
          if (!expired) await delay(10);
        }
        assert.equal(expired, true);
        await first.query('commit');
        const blocked = await pending;
        assert.equal(blocked.ok, false);
        assert.match(blocked.error.message, /PARIS_ADMISSION_NOT_AUTHORIZED/);
      });
      assert.equal((await repair(f)).status, 'queued'); assert.equal((await repair(f)).attempt_count, 0);
    });

    await t.test('one blocked repair preserves its original checkpoint and history while consuming only the remaining attempt', async () => {
      const { f, before, source } = await blockedFixture();
      const a = await grant(service, f);
      assert.deepEqual(a.source_snapshot.initial, {
        status: before.status, error_code: before.error_code, workflow_run_id: before.workflow_run_id,
        candidate: before.candidate, attempt_history: before.attempt_history,
      });
      assert.equal(await result(service, 'select public.settle_paris_repair_admission_v1($1,$2,null) result',
        [f.admissionId, before.ledger_revision]), false);
      assert.equal((await admission(f)).state, 'approved');
      const first = await claim(service, f, { source });
      assert.equal(first.dispatchRequired, true);
      const after = await repair(f);
      assert.equal(after.status, 'dispatched'); assert.equal(after.attempt_count, 2);
      assert.equal(after.goal, before.goal); assert.equal(after.fingerprint, before.fingerprint);
      assert.equal(after.source_job_id, before.source_job_id);
      assert.deepEqual(after.candidate, before.candidate);
      assert.deepEqual(after.attempt_history.slice(0, before.attempt_history.length), before.attempt_history);
      assert.equal(after.attempt_history.length, before.attempt_history.length + 2);
      const [retired, resumed] = after.attempt_history.slice(-2);
      assert.equal(retired.event, 'prior-workflow-association-retired'); assert.equal(retired.runId, 49);
      assert.equal(resumed.retryReason, 'backlog-disposition-requeue'); assert.equal(resumed.error, before.error_code);
      assert.equal(resumed.checkpointHeadSha, before.candidate.checkpoint.headSha);
      assert.equal(resumed.admissionId, f.admissionId); assert.equal(resumed.authorizedBy, f.actorId);
      assert.equal((await claim(service, f, { source, monitor: 62 })).dispatchRequired, false);
      assert.equal((await grant(service, f)).dispatch_nonce, a.dispatch_nonce);

      await result(service, 'select public.bind_paris_repair_dispatch_v1($1,$2,71,1,$3,$4) result',
        [f.admissionId, a.dispatch_nonce, sha, {}]);
      const workerClaim = () => result(service, 'select public.claim_paris_repair_worker_v1($1,$2,$3,71,1,$4) result',
        [f.repairId, f.admissionId, a.dispatch_nonce, sha]);
      const initialWorker = await workerClaim();
      assert.equal(initialWorker.claimFresh, true);
      const continuation = await workerClaim();
      assert.equal(continuation.claimFresh, false);
      assert.equal(continuation.ledger_revision, initialWorker.ledger_revision);
      assert.deepEqual(continuation.candidate, before.candidate);
      assert.deepEqual(continuation.attempt_history, after.attempt_history);
      assert.equal(continuation.attempt_count, 2); assert.equal(await policy(), false);
      assert.equal(await result(db, 'select attempt_count result from public.paris_code_repairs where id=$1', [f.otherRepairId]), 0);
      await assert.rejects(grant(service, { ...f, admissionId: randomUUID() }, {
        revision: continuation.ledger_revision, attempt: continuation.attempt_count,
      }), /PARIS_ADMISSION_SOURCE_CHANGED|PARIS_REPAIR_IN_PROGRESS/);
    });

    await t.test('changed blocked history or checkpoint cannot consume the reviewed grant', async () => {
      for (const changedField of ['attempt_history', 'candidate']) {
        const { f, before, source } = await blockedFixture(); await grant(service, f);
        const changed = changedField === 'attempt_history'
          ? [...before.attempt_history, { retryReason: 'operator-fixed-error-code', error: before.error_code }]
          : { ...before.candidate, checkpoint: { ...before.candidate.checkpoint, headSha: 'b'.repeat(40) } };
        await db.query(`update public.paris_code_repairs set ${changedField}=$2 where id=$1`, [f.repairId, JSON.stringify(changed)]);
        await assert.rejects(claim(service, f, { source }), /PARIS_ADMISSION_SOURCE_CHANGED/);
        assert.equal((await admission(f)).state, 'approved'); assert.equal((await repair(f)).attempt_count, 1);
      }
    });

    await t.test('an unsettled prior worker cannot be replaced by an admitted blocked repair', async () => {
      const { f, source } = await blockedFixture(); await grant(service, f);
      await assert.rejects(claim(service, f, { source: { ...source, resume: {
        ...source.resume, priorWorker: { ...source.resume.priorWorker, status: 'in_progress' },
      } } }), /PARIS_ADMISSION_RESUME_INELIGIBLE/);
      assert.equal((await repair(f)).workflow_run_id, 49); assert.equal((await repair(f)).attempt_count, 1);
      assert.equal((await admission(f)).dispatched_at, null);
    });

    await t.test('malformed zero-write completion and an equivalent consumed retry fail at the database boundary', async () => {
      for (const invalid of ['missing-complete', 'equivalent-retry']) {
        const { f, before } = await blockedFixture();
        if (invalid === 'missing-complete') {
          const changed = structuredClone(before.candidate); delete changed.checkpoint.complete;
          await db.query('update public.paris_code_repairs set candidate=$2 where id=$1', [f.repairId, changed]);
        } else {
          const history = [...before.attempt_history, { retryReason: 'operator-fixed-error-code', error: 'PARIS_PATCH_FAILED / TIME_BUDGET' }];
          await db.query('update public.paris_code_repairs set attempt_history=$2 where id=$1', [f.repairId, JSON.stringify(history)]);
        }
        f.expectedRevision = (await repair(f)).ledger_revision;
        await assert.rejects(grant(service, f), /PARIS_ADMISSION_RESUME_INELIGIBLE/);
        assert.equal(await result(db, 'select count(*)::integer result from public.paris_repair_admissions where id=$1', [f.admissionId]), 0);
        assert.equal((await repair(f)).attempt_count, 1);
      }
    });

    await t.test('NULL, partial, wrong and rerun worker identities cannot bind or claim', async () => {
      const f = await reset(); const a = await grant(service, f); await claim(service, f);
      const bind = args => result(service, 'select public.bind_paris_repair_dispatch_v1($1,$2,$3,$4,$5,$6) result', args);
      const worker = args => result(service, 'select public.claim_paris_repair_worker_v1($1,$2,$3,$4,$5,$6) result', args);
      for (const [run, attempt, head] of [[null, 1, sha], [71, null, sha], [71, 1, null], [71, 2, sha], [71, 1, 'wrong'], [71, 1, 'b'.repeat(40)]]) {
        await assert.rejects(bind([f.admissionId, a.dispatch_nonce, run, attempt, head, {}]), /PARIS_ADMISSION_WORKFLOW_MISMATCH/);
        await assert.rejects(worker([f.repairId, f.admissionId, a.dispatch_nonce, run, attempt, head]), /PARIS_ADMISSION_WORKFLOW_MISMATCH/);
      }
      for (const [run, attempt, head] of [[71, 1, null], [null, 1, sha]]) {
        await assert.rejects(db.query('update public.paris_repair_admissions set worker_run_id=$2,worker_run_attempt=$3,worker_sha=$4 where id=$1',
          [f.admissionId, run, attempt, head]), error => error.code === '23514');
      }
      assert.equal((await repair(f)).status, 'dispatched'); assert.equal((await admission(f)).worker_run_id, null);
      assert.equal(await bind([f.admissionId, a.dispatch_nonce, 71, 1, sha, { complete: true }]), true);
      await assert.rejects(worker([f.repairId, f.admissionId, a.dispatch_nonce, 72, 1, sha]), /PARIS_ADMISSION_WORKFLOW_MISMATCH/);
      const first = await worker([f.repairId, f.admissionId, a.dispatch_nonce, 71, 1, sha]);
      assert.equal(first.status, 'patching'); assert.equal(first.claimFresh, true);
      const continuation = await worker([f.repairId, f.admissionId, a.dispatch_nonce, 71, 1, sha]);
      assert.equal(continuation.attempt_count, 1); assert.equal(continuation.claimFresh, false);
    });

    await t.test('partial worker tuples cannot fall back to lifecycle authority', async () => {
      const f = await reset(); const a = await grant(service, f); await claim(service, f);
      const check = tuple => result(service, 'select public.check_paris_repair_admission_v1($1,$2,$3,$4,$5,$6) result', [f.repairId, ...tuple]);
      assert.equal((await check([null, null, null, null, null])).id, f.admissionId);
      for (const tuple of [
        [f.admissionId, null, null, null, null],
        [null, a.dispatch_nonce, null, null, null],
        [f.admissionId, a.dispatch_nonce, null, 1, sha],
        [null, null, null, 1, null],
        [null, null, null, null, sha],
      ]) await assert.rejects(check(tuple), /PARIS_ADMISSION_WORKFLOW_MISMATCH/);
      assert.equal((await repair(f)).status, 'dispatched');
    });

    await t.test('a policy-owner change withdraws old execution authority without transferring the grant', async () => {
      const f = await reset(); const a = await grant(service, f); await claim(service, f);
      await result(service, 'select public.bind_paris_repair_dispatch_v1($1,$2,$3,$4,$5,$6) result',
        [f.admissionId, a.dispatch_nonce, 71, 1, sha, { complete: true }]);
      await db.query('update public.paris_autopilot_policy set actor_id=$1 where id=true', [f.otherActorId]);
      const check = tuple => result(service, 'select public.check_paris_repair_admission_v1($1,$2,$3,$4,$5,$6) result', [f.repairId, ...tuple]);
      await assert.rejects(check([null, null, null, null, null]), /PARIS_ADMISSION_NOT_AUTHORIZED/);
      await assert.rejects(check([f.admissionId, a.dispatch_nonce, 71, 1, sha]), /PARIS_ADMISSION_NOT_AUTHORIZED/);
      await assert.rejects(result(service, 'select public.claim_paris_repair_worker_v1($1,$2,$3,$4,$5,$6) result',
        [f.repairId, f.admissionId, a.dispatch_nonce, 71, 1, sha]), /PARIS_ADMISSION_NOT_AUTHORIZED/);
      const after = await admission(f);
      assert.equal(after.authorized_by, f.actorId); assert.equal(after.closed_at, null);
      assert.equal((await repair(f)).status, 'dispatched'); assert.equal((await repair(f)).attempt_count, 1);
      const withdrawn = await result(service, 'select public.revoke_paris_repair_admission_v1($1,$2) result', [f.admissionId, f.otherActorId]);
      assert.ok(withdrawn.revoked_at); assert.equal(withdrawn.authorized_by, f.actorId);
      assert.equal(withdrawn.closed_at, null);
    });

    await t.test('a changed main revision cannot consume an approval for a different exact source revision', async () => {
      const f = await reset(); const a = await grant(service, f);
      assert.equal(a.expected_main_sha, sha);
      await assert.rejects(claim(service, f, { source: { ...evidence, mainSha: 'b'.repeat(40) } }), /PARIS_ADMISSION_SOURCE_/);
      assert.equal((await repair(f)).attempt_count, 0); assert.equal((await admission(f)).state, 'approved');
    });

    await t.test('source changes and owner-role revocation invalidate an unclaimed approval', async () => {
      const f = await reset(); await grant(service, f);
      await db.query("update public.paris_code_repairs set goal='A different task' where id=$1", [f.repairId]);
      await assert.rejects(claim(service, f), /PARIS_ADMISSION_SOURCE_CHANGED/);
      assert.equal((await repair(f)).attempt_count, 0);
      const other = await reset(); await grant(service, other);
      await db.query("update public.profiles set role='student' where id=$1", [other.actorId]);
      await assert.rejects(claim(service, other), /PARIS_AUTOPILOT_OWNER_AUTHORITY_REQUIRED/);
      assert.equal((await repair(other)).attempt_count, 0);
    });

    await t.test('a current course source consumes one exact grant and preserves its source rows and global pause', async () => {
      const f = await reset({ course: true }); await grant(service, f);
      const source = await courseEvidence(f);
      const other = await repair({ repairId: f.otherRepairId });
      const claimed = await claim(service, f, { source });
      assert.equal(claimed.dispatchRequired, true); assert.equal(claimed.admissionId, f.admissionId);
      assert.equal((await repair(f)).status, 'dispatched'); assert.equal((await repair(f)).attempt_count, 1);
      assert.equal((await admission(f)).state, 'active'); assert.deepEqual((await admission(f)).source_evidence, source);
      assert.equal((await claim(service, f, { source })).dispatchRequired, false);
      assert.equal((await repair(f)).attempt_count, 1);
      assert.deepEqual(await courseEvidence(f), source);
      assert.deepEqual(await repair({ repairId: f.otherRepairId }), other);
      assert.equal(await policy(), false);
    });

    for (const [name, sql, idKey] of [
      ['job type changes', "update public.ultimate_build_jobs set job_type='render' where id=$1", 'jobId'],
      ['build changes to another allowed status', "update public.ultimate_course_builds set status='blocked' where id=$1", 'buildId'],
      ['owner adds a pause', "update public.ultimate_course_builds set profile='{\"ownerPaused\":true}' where id=$1", 'buildId'],
    ]) await t.test(`a course claim rejects changed source evidence when ${name}`, async () => {
      const f = await reset({ course: true }); const approved = await grant(service, f);
      const source = await courseEvidence(f); const before = await repair(f);
      await db.query(sql, [f[idKey]]);
      await assert.rejects(claim(service, f, { source }), /PARIS_ADMISSION_SOURCE_CHANGED/);
      assert.deepEqual(await repair(f), before); assert.deepEqual(await admission(f), approved);
      assert.equal(await policy(), false);
    });

    await t.test('raw verified status with missing or invalid release evidence never closes an admission as completed', async () => {
      const f = await reset(); await grant(service, f); await claim(service, f);
      const incomplete = { acceptedReleaseSha: sha, tests: 'passed', deployments: 'passed',
        exactRuntimeSha: true, runtimeVerifiedAt: new Date().toISOString() };
      for (const [releaseSha, verification] of [
        [null, null],
        ['invalid', incomplete],
        [sha, null],
        [sha, incomplete],
        [sha, { ...incomplete, completionEvidence: { complete: false } }],
        [sha, { ...incomplete, completionEvidence: { complete: true, checkpoint: { digest: 'invalid' } } }],
      ]) {
        await db.query("update public.paris_code_repairs set status='verified',release_sha=$2,verification=$3 where id=$1", [f.repairId, releaseSha, verification]);
        const current = await repair(f);
        assert.equal(await result(service, 'select public.settle_paris_repair_admission_v1($1,$2,$3) result',
          [f.admissionId, current.ledger_revision, null]), false);
        const a = await admission(f);
        assert.equal(a.state, 'active'); assert.equal(a.closed_at, null);
      }
    });

    await t.test('completion belongs to the consumed attempt and observed worker, with a positive exact-owner control', async () => {
      const completion = () => {
        const head = 'b'.repeat(40), release = 'c'.repeat(40);
        const candidate = { base_sha: sha, branch: { sha: head },
          changed_files: ['lib/synthetic-operation.mjs'], commits: [head] };
        const receipt = { complete: true, sourceCommitSha: head,
          pullRequest: { number: 31, mergeCommitSha: release },
          productionCommit: release, ciRun: { runId: 81, sha: release, conclusion: 'success' },
          liveVerification: { passed: true } };
        receipt.checkpoint = evidenceCheckpoint(receipt);
        return { candidate, release, verification: { acceptedReleaseSha: release,
          tests: 'passed', deployments: 'passed', exactRuntimeSha: true,
          runtimeVerifiedAt: new Date().toISOString(), protectedMerge: true,
          protectedReviewAcceptance: { accepted: true }, pullRequest: { number: 31 },
          runtimeOrigins: ['admin','app','www','store'].map(host => ({
            origin: `https://${host}.elevateforhumanity.org`, verified: true, commit: release,
          })), completionEvidence: receipt } };
      };
      const writeReceipt = async (f, worker) => {
        const completed = completion();
        await db.query("update public.paris_code_repairs set status='verified',workflow_run_id=$2,candidate=$3,release_sha=$4,verification=$5 where id=$1",
          [f.repairId, worker, completed.candidate, completed.release, completed.verification]);
      };
      const settle = async f => result(service, 'select public.settle_paris_repair_admission_v1($1,$2,null) result',
        [f.admissionId, (await repair(f)).ledger_revision]);
      const unconsumed = await reset(); await grant(service, unconsumed);
      await writeReceipt(unconsumed, 71);
      assert.equal(await settle(unconsumed), false);
      assert.equal((await admission(unconsumed)).state, 'approved');

      const f = await reset(); const a = await grant(service, f); await claim(service, f);
      await result(service, 'select public.bind_paris_repair_dispatch_v1($1,$2,71,1,$3,$4) result', [f.admissionId, a.dispatch_nonce, sha, {}]);
      await result(service, 'select public.claim_paris_repair_worker_v1($1,$2,$3,71,1,$4) result', [f.repairId, f.admissionId, a.dispatch_nonce, sha]);
      await writeReceipt(f, 72);
      assert.equal(await settle(f), false);
      await writeReceipt(f, 71);
      assert.equal(await settle(f), true);
      assert.equal((await admission(f)).state, 'completed');
      assert.equal((await repair(f)).attempt_count, 1); assert.equal(await policy(), false);
    });
  } finally {
    if (service) await service.end();
    await db.end();
  }
});
