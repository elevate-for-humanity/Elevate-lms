/**
 * Autonomous recovery sweeper — engine.
 *
 * Adapter contract (implemented for Supabase in
 * supabase-recovery-adapter.mjs; faked in tests):
 *   listCandidates(queueName) -> rows in non-terminal states, oldest first
 *   claim(queueName, row, sweeperId) -> boolean
 *       Atomically claim ONE row for disposition. Must be a
 *       compare-and-swap on the row's observed state (status +
 *       updated_at, the pattern the Dev Studio browser agent already
 *       uses to claim ai_tasks checkpoints) or a lease write guarded
 *       the same way (the pattern claim_ultimate_build_job /
 *       claim_agentic_build_task use with SKIP LOCKED + lease_owner).
 *       Two sweepers racing the same row: exactly one claim succeeds.
 *   applyDisposition(queueName, row, disposition) -> void
 *       Perform the status write for retry / reclaim / escalate.
 *   recordEvent(event) -> boolean
 *       Insert into autonomous_recovery_events; returns false when the
 *       disposition signature already exists (idempotent re-sweep).
 *
 * Order per row: classify -> recordEvent (dedupe gate) -> claim ->
 * apply. Recording first means a crash after the event but before the
 * write leaves a visible audit row, never a silent mutation; the
 * dedupe gate means a re-sweep of an unchanged row does nothing.
 */
import {
  QUEUE_NAMES,
  classifyRecord,
  dispositionSignature,
} from './autonomous-recovery.mjs';

export async function sweepQueue(adapter, queueName, { now = Date.now(), sweeperId, limit = 200 } = {}) {
  const summary = { queue: queueName, scanned: 0, stale: 0, retried: 0, reclaimed: 0, escalated: 0, skippedDuplicate: 0, skippedClaimed: 0, errors: [] };
  const rows = (await adapter.listCandidates(queueName)).slice(0, limit);
  summary.scanned = rows.length;
  for (const row of rows) {
    const disposition = classifyRecord(queueName, row, now);
    if (!disposition) continue;
    summary.stale += 1;
    const signature = dispositionSignature(queueName, row, disposition);
    try {
      const event = {
        queue_name: queueName,
        record_id: row.id,
        action: disposition.action,
        reason: disposition.reason,
        attempts_before: disposition.attempts,
        max_attempts: disposition.maxAttempts,
        signature,
        sweeper_id: sweeperId,
      };
      // Atomic path (2026-12-08): when the adapter offers a single
      // transactional disposition, the ledger event and the row write
      // commit or roll back together — the crash window between
      // recording and applying, which could strand a row behind its
      // own signature, no longer exists. 'unavailable' (RPC not yet
      // deployed) falls through to the legacy sequence below.
      if (typeof adapter.applyRecoveryDisposition === 'function') {
        const outcome = await adapter.applyRecoveryDisposition(queueName, row, disposition, event);
        if (outcome === 'duplicate') { summary.skippedDuplicate += 1; continue; }
        if (outcome === 'lost_claim') { summary.skippedClaimed += 1; continue; }
        if (outcome === 'applied') {
          if (disposition.action === 'retry') summary.retried += 1;
          else if (disposition.action === 'reclaim') summary.reclaimed += 1;
          else summary.escalated += 1;
          continue;
        }
        if (outcome !== 'unavailable') throw new Error('Unexpected recovery disposition outcome');
      }
      const recorded = await adapter.recordEvent(event);
      if (!recorded) { summary.skippedDuplicate += 1; continue; }
      // Visibility-only escalations mutate no queue row (Paris repairs —
      // the repair monitor owns their status; awaiting-approval rows —
      // a human gate). The event record above IS the disposition, and
      // claiming would only stamp updated_at and defeat the signature
      // dedupe on the next sweep.
      const visibilityOnly =
        disposition.action === 'escalate' &&
        (disposition.visibilityOnly === true || queueName === 'paris_code_repairs' || disposition.kind === 'awaiting');
      if (!visibilityOnly) {
        const claimed = await adapter.claim(queueName, row, sweeperId);
        if (!claimed) { summary.skippedClaimed += 1; continue; }
        await adapter.applyDisposition(queueName, row, disposition);
      }
      if (disposition.action === 'retry') summary.retried += 1;
      else if (disposition.action === 'reclaim') summary.reclaimed += 1;
      else summary.escalated += 1;
    } catch (error) {
      summary.errors.push({ record_id: row.id, error: String(error?.message ?? error) });
    }
  }
  return summary;
}

export async function sweepAllQueues(adapter, options = {}) {
  const sweeperId = options.sweeperId ?? `sweeper-${Math.random().toString(36).slice(2, 10)}`;
  const queues = [];
  for (const queueName of QUEUE_NAMES) {
    queues.push(await sweepQueue(adapter, queueName, { ...options, sweeperId }));
  }
  const totals = queues.reduce(
    (acc, q) => ({
      scanned: acc.scanned + q.scanned,
      stale: acc.stale + q.stale,
      retried: acc.retried + q.retried,
      reclaimed: acc.reclaimed + q.reclaimed,
      escalated: acc.escalated + q.escalated,
    }),
    { scanned: 0, stale: 0, retried: 0, reclaimed: 0, escalated: 0 },
  );
  return { sweeperId, queues, totals };
}
