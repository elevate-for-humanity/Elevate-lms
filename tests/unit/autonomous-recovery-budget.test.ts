// @vitest-environment node
// The ephemeral database contains no production credentials or customer data.
import { test } from 'vitest';
import {terminalClaimQuery} from '../../scripts/supabase/reviewed-stabilization-migrations.mjs';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createSupabaseRecoveryAdapter } from '../../lib/recovery/supabase-recovery-adapter.mjs';
import { classifyRecord, dispositionSignature } from '../../lib/recovery/autonomous-recovery.mjs';

type Job = { id: string; attempts?: number; attempt_count?: number; status: string; last_error?: string };
type SqlResult = { row: Job; result: string; action: string; attempts: number; status: string; reason: string };
type RpcInput = {
  p_queue_name: string;
  p_record_id: string;
  p_expected_status: string;
  p_expected_updated_at: string | null;
  p_expected_lease_owner: string | null;
  p_event: Record<string, unknown>;
  p_patch: Record<string, unknown> | null;
};

const migration = (name: string) =>
  readFileSync(new URL(`../../supabase/migrations/${name}.sql`, import.meta.url), 'utf8');

function workerClaimSchema() {
  // Install the worker's actual claim definitions and guards without the
  // unrelated media and external-compute routines from the same migrations.
  const worker = migration('20261027182305_parallel_lesson_autopilots');
  const claim = worker.slice(
    worker.indexOf('CREATE OR REPLACE FUNCTION public.claim_ultimate_course_role_job'),
    worker.indexOf('CREATE OR REPLACE FUNCTION public.claim_ultimate_lesson_autopilot'),
  );
  const external = migration('20261101002643_restore_disabled_external_course_contracts');
  const guard = external.slice(
    external.lastIndexOf('do $migration$', external.indexOf('claim_ultimate_course_role_job')),
    external.indexOf('do $permissions$', external.indexOf('claim_ultimate_course_role_job')),
  );
  assert.match(claim, /claim_ultimate_build_job/);
  assert.match(guard, /external_execution_id IS NULL/);
  return [
    claim,
    guard,
    migration('20261106134500_require_explicit_owner_unpause_on_worker_claim'),
    migration('20261115120000_normalize_ultimate_exhausted_job_budget'),
    migration('20261207160000_autonomous_recovery'),
  ].join('\n');
}

test(
  'sweeps preserve worker-owned attempts and commit recovery events atomically',
  { timeout: 30000 },
  async ({ onTestFinished }) => {
    const sql = migration('20261208130000_autonomous_recovery_atomic_disposition');
    const db = new PGlite();
    const q = async (txt: string, params: unknown[] = []) =>
      (await db.query<SqlResult>(txt, params)).rows;
    onTestFinished(() => db.close());
    await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema auth; create table auth.users(id uuid primary key);
create function auth.role() returns text language sql as $$ select 'service_role'::text $$;
create type public.course_status as enum ('active','archived');
create table public.courses(id uuid primary key,status public.course_status);
create table public.ultimate_autopilot_pools(build_id uuid,state text);
create function public.ultimate_autopilot_job_ready(uuid) returns boolean language sql as $$ select false $$;
create table public.ultimate_course_builds(id uuid primary key,course_id uuid,profile jsonb, status text,current_step text,findings jsonb,updated_at timestamptz);
create table public.ultimate_build_jobs(id uuid primary key,build_id uuid,payload jsonb,status text,attempts int,max_attempts int,last_error text,lease_owner text,lease_expires_at timestamptz,heartbeat_at timestamptz,available_at timestamptz,created_at timestamptz,updated_at timestamptz,execution_generation bigint default 0,external_execution_id uuid,priority integer default 0);
create table public.ultimate_job_attempt_history(job_id uuid,execution_generation bigint,worker_id text,event_type text);
create table public.ai_tasks(id uuid primary key,status text,attempts integer,max_attempts int,error_message text,completed_at timestamptz,updated_at timestamptz);
create table public.agentic_build_tasks(id uuid primary key,status text,attempt_count int,max_attempts int,error text,lease_owner text,lease_expires_at timestamptz,heartbeat_at timestamptz,next_attempt_at timestamptz);
`);
    await db.exec(workerClaimSchema());
    const terminalFence = migration('20261211123426_fence_terminal_ultimate_build_claims');
    const claimPrivileges = 'public.claim_ultimate_course_role_job(text,integer,text)';
    const claimReady = async (allowOriginal: boolean) =>
      (await db.query<{terminal_claim_ready:boolean}>(terminalClaimQuery(allowOriginal))).rows[0].terminal_claim_ready;
    assert.equal(await claimReady(true),false);
    await db.exec(`revoke all on function ${claimPrivileges} from public,anon,authenticated;
      grant execute on function ${claimPrivileges} to service_role`);
    assert.equal(await claimReady(true),true);
    assert.equal(await claimReady(false),false);
    await db.exec(terminalFence);
    await db.exec(terminalFence);
    assert.equal(await claimReady(false),true);
    await db.exec(sql);
    await db.exec(sql);
    const course = crypto.randomUUID(),
      build = crypto.randomUUID(),
      job = crypto.randomUUID();
    await q("insert into courses values ($1,'archived')", [course]);
    await q(
      "insert into ultimate_course_builds(id,course_id,profile,status,updated_at) values($1,$2,'{\"ownerPaused\":true}'::jsonb,'running',now()-interval '4 days')",
      [build, course],
    );
    await q(
      "insert into ultimate_build_jobs(id,build_id,status,attempts,max_attempts,created_at,updated_at,available_at) values ($1,$2,'queued',4,5,now()-interval '4 days',now()-interval '4 days',now()-interval '4 days')",
      [job, build],
    );
    const dispatch = async ({
      p_queue_name,
      p_record_id,
      p_expected_status,
      p_expected_updated_at,
      p_expected_lease_owner,
      p_event,
      p_patch,
    }: RpcInput) =>
      (
        await q('select public.apply_autonomous_recovery_disposition_v1($1,$2,$3,$4,$5,$6,$7) as result', [
          p_queue_name,
          p_record_id,
          p_expected_status,
          p_expected_updated_at,
          p_expected_lease_owner,
          p_event,
          p_patch,
        ])
      )[0].result;
    const observed = async (table: string, id: string) => {
      assert.ok(['ultimate_build_jobs', 'agentic_build_tasks', 'ai_tasks'].includes(table));
      return (await q('select to_jsonb(t) as row from ' + table + ' t where id=$1', [id]))[0].row;
    };
    const queue = 'ultimate_build_jobs';
    const jobRow = () => observed(queue, job);
    const events = () => q('select * from autonomous_recovery_events');
    async function apply(name: string, row: Job & { _attemptsVirtual?: boolean }) {
      const d = classifyRecord(name, row);
      assert(d);
      const event = {
        queue_name: name,
        record_id: row.id,
        action: d.action,
        reason: d.reason,
        attempts_before: d.attempts,
        max_attempts: d.maxAttempts,
        signature: dispositionSignature(name, row, d),
        sweeper_id: 'fixture',
      };
      let args: RpcInput | undefined;
      const adapter = createSupabaseRecoveryAdapter({
        rpc: async (fn: string, a: RpcInput) => {
          args = a;
          assert.equal(fn, 'apply_autonomous_recovery_disposition_v1');
          return { data: await dispatch(a) };
        },
      });
      const result = await adapter.applyRecoveryDisposition(name, row, d, event);
      assert(args);
      return { result, args };
    }

    // Two observations leave the same queued job at 4/5 with one escalation.
    const old = await jobRow();
    const [{ result: r1, args }, { result: r2 }] = await Promise.all([apply(queue, old), apply(queue, old)]);
    assert.deepEqual([r1, r2].sort(), ['applied', 'duplicate']);
    assert.deepEqual(await jobRow(), old);
    assert.equal((await events()).length, 1);
    assert.equal((await events())[0].action, 'escalate');

    // Reject forged counters and mismatched event IDs.
    await assert.rejects(dispatch({ ...args, p_patch: { attempts: 5, status: 'queued' } }), { code: 'AR003' });
    await assert.rejects(dispatch({ ...args, p_event: { ...args.p_event, record_id: crypto.randomUUID() } }), {
      code: 'AR002',
    });
    assert.equal((await events()).length, 1);

    // Only the worker may spend the fifth attempt once all holds clear.
    const claim = () => q("select * from claim_ultimate_build_job('worker',300)");
    assert.equal((await claim()).length, 0);
    await q("update courses set status='active'");
    assert.equal((await claim()).length, 0);
    await q(`update ultimate_course_builds set profile='{"ownerPaused":false}'`);
    for (const status of ['archived','published','cancelled','canceled']) {
      await q('update ultimate_course_builds set status=$1', [status]);
      assert.equal((await claim()).length,0);
      assert.deepEqual(await jobRow(),old);
    }
    // A verified repair image may have requeued work on a blocked parent.
    await q("update ultimate_course_builds set status='blocked'");
    const claimed = await claim();
    assert.equal(claimed[0].attempts, 5);
    assert.equal(claimed[0].status, 'running');
    assert.equal((await claim()).length, 0);
    assert.equal((await q('select * from ultimate_job_attempt_history')).length, 1);

    // A concurrent renewal rolls back the event. A dead lease costs no attempt.
    await q(
      "update ultimate_build_jobs set lease_expires_at=now()-interval '2 days', heartbeat_at=now()-interval '2 days',updated_at=now()-interval '2 days',attempts=4",
    );
    const dead = await jobRow();
    await q("update ultimate_course_builds set status='archived'");
    assert.equal((await claim()).length, 0);
    assert.deepEqual(await jobRow(),dead);
    await q("update ultimate_course_builds set status='running'");
    await q("update ultimate_build_jobs set lease_expires_at=now()+interval '1 hour'");
    await assert.rejects(apply(queue, dead), { code: 'AR001' });
    assert.equal((await events()).length, 1);
    await q("update ultimate_build_jobs set lease_expires_at=now()-interval '1 hour'");
    assert.equal((await apply(queue, dead)).result, 'applied');
    assert.equal((await jobRow()).status, 'queued');
    assert.equal((await jobRow()).attempts, 4);

    // A genuine exhaustion must persist the same failure reason as the event.
    await q(
      "update ultimate_build_jobs set lease_expires_at=now()-interval '2 days', heartbeat_at=now()-interval '2 days',updated_at=now()-interval '2 days',attempts=5,status='running',lease_owner='old'",
    );
    assert.equal((await apply(queue, await jobRow())).result, 'applied');
    const terminal = await jobRow();
    assert.equal(terminal.status, 'failed');
    assert.match(terminal.last_error, /attempts exhausted/);
    assert.equal(
      (await q("select * from autonomous_recovery_events where action='escalate' and attempts_before=5"))[0]
        .reason,
      terminal.last_error,
    );

    // The agentic queue has no updated_at. A fresh heartbeat fences the write.
    const aid = crypto.randomUUID();
    await q(
      "insert into agentic_build_tasks(id,status,attempt_count,max_attempts,lease_owner,heartbeat_at,lease_expires_at) values ($1,'running',2,3,'agent',now()-interval '2 days',now()-interval '2 days')",
      [aid],
    );
    const ag = () => observed('agentic_build_tasks', aid);
    const snapshot = await ag();
    await q('update agentic_build_tasks set heartbeat_at=now()');
    await assert.rejects(apply('agentic_build_tasks', snapshot), { code: 'AR001' });
    await q("update agentic_build_tasks set heartbeat_at=now()-interval '2 days'");
    assert.equal((await apply('agentic_build_tasks', snapshot)).result, 'applied');
    assert.equal((await ag()).attempt_count, 2);
    assert.equal((await ag()).status, 'queued');

    // Current AI tasks have their own fenced receipt reconciler.
    const ai = crypto.randomUUID();
    await q(
      "insert into ai_tasks(id,status,attempts,max_attempts,updated_at) values($1,'running',1,3,now()-interval '3 days')",
      [ai],
    );
    const rich = await observed('ai_tasks', ai);
    const richApply = await apply('ai_tasks', rich);
    assert.equal(richApply.result, 'applied');
    assert.deepEqual(await observed('ai_tasks', ai), rich);
    await assert.rejects(dispatch({ ...richApply.args, p_patch: { status: 'queued' } }), { code: 'AR003' });

    // The historic schema can recover with a virtual event budget.
    const legacy = crypto.randomUUID();
    await db.exec('alter table ai_tasks drop column attempts, drop column max_attempts');
    await db.exec('alter table ai_tasks rename column error_message to error');
    await q("insert into ai_tasks(id,status,updated_at) values($1,'running',now()-interval '3 days')", [legacy]);
    const legacyRow = await observed('ai_tasks', legacy);
    assert.equal((await apply('ai_tasks', { ...legacyRow, _attemptsVirtual: true })).result, 'applied');
    assert.equal((await observed('ai_tasks', legacy)).status, 'queued');

    // Execution of the RPC must stay restricted to service_role.
    const role = await q(
      "select has_function_privilege('anon',oid,'EXECUTE') anon,has_function_privilege('authenticated',oid,'EXECUTE') auth,has_function_privilege('service_role',oid,'EXECUTE') service from pg_proc where proname='apply_autonomous_recovery_disposition_v1'",
    );
    assert.deepEqual(role, [{ anon: false, auth: false, service: true }]);
  },
);
