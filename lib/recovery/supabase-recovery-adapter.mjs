/**
 * Supabase adapter for the autonomous recovery sweeper.
 *
 * Race safety, per queue, using only patterns this repo already has:
 *  - ai_tasks / paris_code_repairs: compare-and-swap on
 *    (id, status, updated_at) — the exact claim shape the Dev Studio
 *    browser agent uses for ai_tasks checkpoints. A racing sweeper
 *    that already touched the row changes updated_at, so the loser's
 *    update matches 0 rows.
 *  - ultimate_build_jobs / agentic_build_tasks: lease write
 *    (lease_owner = sweeper, short lease_expires_at) guarded by the
 *    same CAS; the tables' own claim functions already treat an
 *    expired lease as reclaimable, so a sweeper that dies mid-sweep
 *    cannot strand the row under its own lease.
 *  - ultimate_course_builds: CAS on (id, status, updated_at).
 *
 * ai_tasks shape ambiguity (see autonomous-recovery.mjs): the adapter
 * probes which columns exist ONCE per sweep by attempting the rich
 * select and falling back to the 2024 select. Rich shape fields are
 * mapped onto the policy engine's neutral names (attempts,
 * error_message); the 2024 shape has no attempts column, so the
 * adapter counts prior recovery events for the row to enforce the
 * ceiling — attempts are never invented into a column that may not
 * exist.
 */
import { QUEUE_POLICIES, normalizeStatus } from './autonomous-recovery.mjs';

const NON_TERMINAL = {
  ai_tasks: ['queued', 'QUEUED', 'pending', 'running', 'RUNNING', 'IN_PROGRESS', 'awaiting_approval', 'PENDING_APPROVAL', 'blocked'],
  ultimate_build_jobs: ['queued', 'running'],
  ultimate_course_builds: ['running', 'queued', 'pending'],
  agentic_build_tasks: ['queued', 'running', 'waiting_for_approval', 'waiting_for_user'],
  paris_code_repairs: ['queued', 'dispatched', 'patching', 'validating', 'deploying', 'verifying'],
};

const SELECTS = {
  ai_tasks: {
    rich: 'id,status,attempts,max_attempts,error_message,created_at,updated_at,started_at',
    base: 'id,status,error,created_at,updated_at,started_at',
  },
  ultimate_build_jobs: 'id,status,attempts,max_attempts,last_error,lease_owner,lease_expires_at,heartbeat_at,available_at,external_execution_id,created_at,updated_at',
  ultimate_course_builds: 'id,status,recovery_attempts,current_step,findings,created_at,updated_at',
  agentic_build_tasks: 'id,status,attempt_count,max_attempts,error,lease_owner,lease_expires_at,heartbeat_at,next_attempt_at,created_at,started_at',
  paris_code_repairs: 'id,status,error_code,attempt_count,created_at,updated_at,dispatched_at',
};

function neutralise(queueName, row, priorRecoveryAttempts) {
  if (!row) return row;
  const out = { ...row };
  if (queueName === 'ai_tasks') {
    if (!Number.isFinite(out.attempts)) out.attempts = priorRecoveryAttempts ?? 0;
  }
  if (queueName === 'paris_code_repairs' && Number.isFinite(out.attempt_count) && !Number.isFinite(out.attempts)) {
    out.attempts = out.attempt_count;
  }
  if (queueName === 'ultimate_course_builds' && !Number.isFinite(out.recovery_attempts)) {
    out.recovery_attempts = 0;
  }
  return out;
}

// agentic_build_tasks is the one queue with NO updated_at column in
// any migration (base 20260822183500 + lease columns 20260902223000):
// its CAS guard is the lease_owner value instead of an updated_at
// stamp. Every other queue carries updated_at in both of its shapes.
const HAS_UPDATED_AT = { agentic_build_tasks: false };

export function createSupabaseRecoveryAdapter(db) {
  const shapeCache = {};
  const claimStamps = new Map(); // `${queue}:${id}` -> { column, value } guard written by claim()
  return {
    async listCandidates(queueName) {
      const policy = QUEUE_POLICIES[queueName];
      let select = SELECTS[queueName];
      if (queueName === 'ai_tasks') select = shapeCache.ai_tasks ?? select.rich;
      const { data, error } = await db
        .from(policy.table)
        .select(select)
        .in('status', NON_TERMINAL[queueName])
        .order('created_at', { ascending: true })
        .limit(500);
      if (error) {
        if (queueName === 'ai_tasks' && shapeCache.ai_tasks === undefined && ['42703', 'PGRST204'].includes(error.code)) {
          // Rich columns absent -> the other migration definition (or
          // an older live shape) holds. Retry once with the 2024 shape.
          shapeCache.ai_tasks = SELECTS.ai_tasks.base;
          return this.listCandidates(queueName);
        }
        throw error;
      }
      const rows = data ?? [];
      if (queueName !== 'ai_tasks') return rows.map((r) => neutralise(queueName, r));
      // Enforce ceilings for shapeless rows from the event ledger.
      const out = [];
      for (const row of rows) {
        let prior = 0;
        if (shapeCache.ai_tasks === SELECTS.ai_tasks.base) {
          const { count, error: countError } = await db
            .from('autonomous_recovery_events')
            .select('id', { count: 'exact', head: true })
            .eq('queue_name', queueName)
            .eq('record_id', row.id)
            .in('action', ['retry', 'reclaim']);
          if (countError) throw countError;
          prior = count ?? 0;
        }
        const neutral = neutralise(queueName, row, prior);
        // The policy engine needs an attempts number, but for a
        // shapeless row that number is VIRTUAL (counted from the
        // event ledger) — applyDisposition must never write it back
        // into a column this shape does not have.
        if (shapeCache.ai_tasks === SELECTS.ai_tasks.base) neutral._attemptsVirtual = true;
        out.push(neutral);
      }
      return out;
    },

    async recordEvent(event) {
      const { error } = await db.from('autonomous_recovery_events').insert(event);
      if (!error) return true;
      // Unique-violation on signature == this exact disposition was
      // already recorded by an earlier (or racing) sweep: idempotent.
      if (error.code === '23505' || /duplicate|unique/i.test(String(error.message ?? ''))) return false;
      throw error;
    },

    async claim(queueName, row, sweeperId) {
      const policy = QUEUE_POLICIES[queueName];
      const hasUpdatedAt = HAS_UPDATED_AT[queueName] !== false;
      const patch = {};
      if (hasUpdatedAt) patch.updated_at = new Date().toISOString();
      if (queueName === 'ultimate_build_jobs' || queueName === 'agentic_build_tasks') {
        patch.lease_owner = `recovery:${sweeperId}`;
        patch.lease_expires_at = new Date(Date.now() + 120_000).toISOString();
      }
      let q = db.from(policy.table).update(patch).eq('id', row.id).eq('status', row.status);
      const observed = (column) => row[column] == null ? q.is(column, null) : q.eq(column, row[column]);
      if (hasUpdatedAt) q = observed('updated_at');
      if (queueName === 'ultimate_build_jobs' || queueName === 'agentic_build_tasks') {
        // An owner can renew its lease without changing its name.
        for (const column of ['lease_owner', 'lease_expires_at', 'heartbeat_at', 'max_attempts']) q = observed(column);
        q = observed(queueName === 'ultimate_build_jobs' ? 'attempts' : 'attempt_count');
        if (queueName === 'ultimate_build_jobs') q = q.is('external_execution_id', null);
      }
      const { data, error } = await q.select('id');
      if (error) throw error;
      const ok = Array.isArray(data) && data.length === 1;
      if (ok) {
        claimStamps.set(
          `${queueName}:${row.id}`,
          hasUpdatedAt
            ? { column: 'updated_at', value: patch.updated_at }
            : { column: 'lease_owner', value: patch.lease_owner },
        );
      }
      return ok;
    },

    /**
     * The exact row patch a disposition implies, or null when the
     * disposition is visibility-only (awaiting-approval escalations and
     * the escalate-only paris_code_repairs queue mutate no queue row —
     * the ledger event IS the disposition). Shared by the legacy
     * three-write path (applyDisposition) and the atomic RPC path
     * (applyRecoveryDisposition) so both apply identical writes.
     */
    buildDispositionPatch(queueName, row, disposition) {
      const policy = QUEUE_POLICIES[queueName];
      const hasUpdatedAt = HAS_UPDATED_AT[queueName] !== false;
      const nowIso = new Date().toISOString();
      const stampPatch = (patch) => (hasUpdatedAt ? { ...patch, updated_at: nowIso } : patch);
      let patch = null;
      if (disposition.visibilityOnly || (disposition.action === 'escalate' && disposition.kind === 'awaiting')) {
        return null; // visibility only: the escalation event IS the record
      }
      if (queueName === 'paris_code_repairs') {
        return null; // escalate-only queue: never write a repair's status here
      }
      if (disposition.action === 'retry' || disposition.action === 'reclaim') {
        patch = stampPatch({ status: policy.queuedStatus });
        if (queueName === 'ai_tasks' && shapeCache.ai_tasks === SELECTS.ai_tasks.base) {
          // Base shape is one of the two migration definitions, which
          // disagree on spelling AND on the status CHECK constraint
          // (2024: pending/failed; gateway: QUEUED/FAILED). Never
          // write a spelling the row's own family would reject: a
          // stale queued row keeps its exact status (the re-stamp is
          // the updated_at/claim), a reclaimed running row takes its
          // family's queued spelling.
          const upper = row.status === row.status.toUpperCase();
          patch.status = disposition.kind === 'queued' ? row.status : upper ? 'QUEUED' : 'pending';
        }
        // Real attempts are spent only by a fenced worker claim. Incrementing
        // on reclaim would let the exhausted-budget trigger turn 4/5 into
        // failed before the final worker ever had a chance to run.
        if (queueName === 'ultimate_build_jobs') {
          patch.lease_owner = null; patch.lease_expires_at = null; patch.heartbeat_at = null;
          patch.available_at = disposition.nextAttemptAt;
        }
        if (queueName === 'agentic_build_tasks') {
          patch.lease_owner = null; patch.lease_expires_at = null; patch.heartbeat_at = null;
          patch.next_attempt_at = disposition.nextAttemptAt;
        }
        if (queueName === 'ultimate_course_builds') {
          patch.recovery_attempts = (row.recovery_attempts ?? 0) + 1;
          patch.current_step = row.current_step ?? 'recovery-requeue';
        }
      } else {
        // escalate with a failure state on the queue itself
        patch = stampPatch({ status: policy.failedStatus });
        if (queueName === 'ai_tasks' && shapeCache.ai_tasks === SELECTS.ai_tasks.base) {
          patch.status = row.status === row.status.toUpperCase() ? 'FAILED' : 'failed';
        }
        if (policy.failureReasonField && queueName !== 'ultimate_course_builds') {
          // ai_tasks' failure column follows the probed shape: the
          // live/rich shape writes error_message; the 2024 and gateway
          // definitions name the same column `error`.
          const reasonField = queueName === 'ai_tasks' && shapeCache.ai_tasks === SELECTS.ai_tasks.base
            ? 'error'
            : policy.failureReasonField;
          patch[reasonField] = disposition.reason;
        }
        if (queueName === 'ultimate_build_jobs' || queueName === 'agentic_build_tasks') {
          patch.lease_owner = null; patch.lease_expires_at = null;
        }
        if (queueName === 'ultimate_course_builds') {
          const findings = Array.isArray(row.findings) ? row.findings : [];
          patch.findings = [...findings, { source: 'autonomous-recovery', reason: disposition.reason, at: nowIso }];
          patch.recovery_attempts = (row.recovery_attempts ?? 0) + 1;
        }
        if (queueName === 'ai_tasks' && normalizeStatus(row.status) === 'running') {
          patch.completed_at = nowIso;
        }
      }
      return patch;
    },

    async applyDisposition(queueName, row, disposition) {
      const policy = QUEUE_POLICIES[queueName];
      const patch = this.buildDispositionPatch(queueName, row, disposition);
      if (!patch) return; // visibility-only: the escalation event IS the record
      // Guard on the stamp OUR claim wrote (updated_at, or lease_owner
      // for agentic_build_tasks): only the claim holder can know it,
      // and any writer since the claim changes it again.
      const stamp = claimStamps.get(`${queueName}:${row.id}`);
      let q = db.from(policy.table).update(patch).eq('id', row.id);
      if (!stamp) throw new Error('Missing recovery claim');
      q = q.eq(stamp.column, stamp.value).eq('status', row.status);
      const { data, error } = await q.select('id');
      if (error) throw error;
      if (!Array.isArray(data) || data.length !== 1) {
        throw new Error(`disposition write matched ${data?.length ?? 0} rows for ${queueName}:${row.id} (row moved after claim)`);
      }
      claimStamps.delete(`${queueName}:${row.id}`);
    },

    /**
     * Atomic disposition (2026-12-08): the ledger event insert and the
     * guarded row write commit or roll back together inside
     * apply_autonomous_recovery_disposition_v1, replacing the legacy
     * recordEvent -> claim -> applyDisposition sequence, whose crash
     * window could strand a row behind its own recorded signature.
     * Returns:
     *   'applied'    — event + disposition committed together;
     *   'duplicate'  — this exact disposition was already applied;
     *   'lost_claim' — the row moved after it was observed; the event
     *                  rolled back with the write, so a later sweep
     *                  re-classifies the row as a fresh episode;
     *   'unavailable'— the RPC is not deployed yet (or the client has
     *                  no rpc): the caller falls back to the legacy
     *                  three-write sequence for this row.
     */
    async applyRecoveryDisposition(queueName, row, disposition, event) {
      if (typeof db.rpc !== 'function') return 'unavailable';
      const hasUpdatedAt = HAS_UPDATED_AT[queueName] !== false;
      const patch = this.buildDispositionPatch(queueName, row, disposition);
      const { data, error } = await db.rpc('apply_autonomous_recovery_disposition_v1', {
        p_queue_name: queueName,
        p_record_id: row.id,
        p_expected_status: row.status,
        p_expected_updated_at: hasUpdatedAt ? (row.updated_at ?? null) : null,
        p_expected_lease_owner: row.lease_owner ?? null,
        p_event: event,
        p_patch: patch,
      });
      if (error) {
        if (error.code === 'AR001') return 'lost_claim';
        // A missing dependency inside the RPC must never trigger a
        // second, non-atomic write. Only a missing endpoint can fall back.
        if (error.code === 'PGRST202') return 'unavailable';
        throw error;
      }
      if (data !== 'applied' && data !== 'duplicate') throw new Error('Invalid recovery RPC result');
      return data;
    },
  };
}
