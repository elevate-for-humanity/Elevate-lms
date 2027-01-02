/**
 * Queued-undispatched sweep (PARIS queue completion, Dec 28, 2026).
 *
 * Why queued rows could sit undispatched indefinitely (code audit,
 * code-repair.ts runParisCodeRepairTick + paris-queue-detector.ts):
 *  - The tick claims AT MOST ONE repair per pass (the queue scan breaks
 *    at the first eligible candidate and returns), and several early
 *    returns precede the scan entirely: at-capacity, the owned-model
 *    readiness probe (OWNED_MODEL_READINESS_UNVERIFIED), and
 *    awaitingWorkflow for non-platform ticks. Any of those conditions
 *    persisting means zero claims while the queue grows.
 *  - The queue detector fired the tick only when the OLDEST queued row
 *    passed a 10-minute grace or the tick looked stale, and recorded
 *    only aggregate counts. No machinery ever named an individual
 *    undispatched row, however old it became — a fresh, well-formed
 *    filing (6c9d2907, Dec 28, 2026) sat queued 40+ minutes with only
 *    its intake event.
 *  - Source-linked rows whose source disposition is not 'repair' stay
 *    queued BY DESIGN (the scan records queuedDisposition and moves
 *    on), and deployment rows awaiting current-execution evidence stay
 *    queued too. Those waits were named on the row but never escalated.
 *
 * This sweep is the durable guarantee, and it lives INSIDE the existing
 * detector pass (paris-queue-detector.ts calls it every pass) — no
 * parallel system. Every queued row older than the bound is either:
 *  - dispatched through the normal path (the injected tick — the same
 *    claim_paris_core_dispatch claim the tick always used), verified by
 *    re-reading the row afterwards; or
 *  - escalated: a named reason recorded on the row itself
 *    (verification.queueSweep + an attempt_history entry), so the wait
 *    is a ledger fact with a reason code, never silence.
 * Fresh rows (inside the bound) are never touched.
 *
 * Capacity honesty (Dec 29, 2026 stall audit): the tick reports
 * atCapacity when every repair slot is occupied (default capacity is
 * one). The sweep previously ignored that signal: it burned all three
 * per-pass dispatch attempts against a full house and stamped each
 * targeted row QUEUE_SWEEP_DISPATCH_NOT_CLAIMED — a claim failure the
 * tick never actually made. Now an at-capacity tick result stops
 * dispatch attempts for the rest of the pass, and every remaining
 * dispatch-classified row is stamped QUEUE_SWEEP_CAPACITY_DEFERRED:
 * named, truthful, and retried next pass when a slot may be free.
 */

export const QUEUED_UNDISPATCHED_BOUND_MS = 30 * 60_000;
export const QUEUE_SWEEP_MAX_DISPATCH_ATTEMPTS = 3;
export const QUEUE_SWEEP_MAX_ESCALATIONS = 25;

/** Queued rows carrying one of these codes are waiting on their source,
 * not on dispatch: the tick's queue scan re-evaluates the source every
 * pass and deliberately does not claim them. The sweep escalates the
 * wait by name instead of dispatching blind against a source that is
 * not in a repairable state. */
export const QUEUE_SWEEP_SOURCE_WAITING_CODES = new Set([
  'SOURCE_DEPENDENCY_EVIDENCE_REQUIRED',
  'SOURCE_DEFECT_EVIDENCE_REQUIRED',
  'SOURCE_WORKER_COMPLETED_ACCEPTANCE_PENDING',
  'SOURCE_REPAIR_INELIGIBLE_CURRENT_STATE',
]);

const SOURCE_WAITING_INPUT = {
  SOURCE_DEPENDENCY_EVIDENCE_REQUIRED: 'The source job\u2019s dependency evidence: its recorded failure is a dependency failure, not a code defect this repair can patch.',
  SOURCE_DEFECT_EVIDENCE_REQUIRED: 'Defect evidence from the source job sufficient to localize the code defect.',
  SOURCE_WORKER_COMPLETED_ACCEPTANCE_PENDING: 'Source acceptance: the source worker completed and its acceptance is pending.',
  SOURCE_REPAIR_INELIGIBLE_CURRENT_STATE: 'A source state in which the defect is repairable: the build is paused, superseded, published or otherwise not currently repairable.',
};

/**
 * Pure classification of one queued row at `now`. Returns
 * {action: 'none'|'dispatch'|'escalate', reasonCode, ...}.
 * 'dispatch' means the row is claim-admissible on its own record
 * (no release, no recorded no-replay disposition, well-formed attempt
 * count, no source wait) — the normal claim path remains the sole
 * dispatcher and re-validates everything at claim time.
 */
export function classifyUndispatchedQueued(repair, now = Date.now()) {
  if (!repair || repair.status !== 'queued') {
    return {action: 'none', reasonCode: 'ROW_NOT_QUEUED',
      reason: 'Only status=queued rows are in the undispatched sweep.'};
  }
  const createdAt = Date.parse(repair.created_at ?? '');
  if (!Number.isFinite(createdAt)) {
    return {action: 'escalate', reasonCode: 'QUEUE_SWEEP_CREATED_AT_UNREADABLE',
      reason: 'The row\u2019s created_at cannot be read, so its queue age cannot be proven. Escalated by name rather than dispatched or silently left.'};
  }
  const ageMs = now - createdAt;
  if (ageMs <= QUEUED_UNDISPATCHED_BOUND_MS) {
    return {action: 'none', reasonCode: 'WITHIN_UNDISPATCHED_BOUND', ageMs,
      reason: 'The row is still inside the bounded dispatch age; the ordinary tick owns it.'};
  }
  if (repair.release_sha != null) {
    return {action: 'escalate', reasonCode: 'QUEUE_SWEEP_RELEASE_ALREADY_RECORDED', ageMs,
      reason: 'The row already carries a release_sha; it cannot be claimed again. Its presence in queued is a record inconsistency a human must reconcile.'};
  }
  if (repair.verification?.reconciliation?.replay === false) {
    return {action: 'escalate', reasonCode: 'QUEUE_SWEEP_REPLAY_FORBIDDEN', ageMs,
      reason: 'The row\u2019s own reconciliation recorded replay=false. Dispatching it would override a recorded decision.'};
  }
  if (!Number.isSafeInteger(repair.attempt_count) || repair.attempt_count < 0) {
    return {action: 'escalate', reasonCode: 'QUEUE_SWEEP_ATTEMPT_COUNT_INVALID', ageMs,
      reason: 'The row carries a malformed attempt count, so no claim is admissible from it.'};
  }
  if (QUEUE_SWEEP_SOURCE_WAITING_CODES.has(repair.error_code)) {
    return {action: 'escalate', reasonCode: 'QUEUE_SWEEP_SOURCE_WAITING', ageMs,
      errorCode: repair.error_code, inputNeeded: SOURCE_WAITING_INPUT[repair.error_code],
      reason: 'The repair is waiting on its source, not on dispatch: ' + SOURCE_WAITING_INPUT[repair.error_code]};
  }
  return {action: 'dispatch', reasonCode: 'QUEUE_SWEEP_UNDISPATCHED_PAST_BOUND', ageMs,
    reason: 'Queued past the bounded dispatch age with no claim recorded. Dispatch through the normal claim path.'};
}

/** Pure plan over a set of queued rows. */
export function planQueuedSweep(rows, now = Date.now()) {
  const decisions = [];
  const counts = {dispatch: 0, escalate: 0, none: 0};
  for (const repair of rows ?? []) {
    const decision = classifyUndispatchedQueued(repair, now);
    counts[decision.action]++;
    decisions.push({id: repair?.id ?? null, ...decision});
  }
  return {decisions, counts};
}

async function stampEscalation(db, repair, decision, now) {
  if (repair.verification?.queueSweep?.reasonCode === decision.reasonCode) {
    return 'already-recorded';
  }
  if (!repair.id || !Number.isSafeInteger(repair.ledger_revision) || repair.ledger_revision < 0 ||
      !Number.isSafeInteger(repair.attempt_count) || !Array.isArray(repair.attempt_history ?? [])) {
    return 'invalid-snapshot';
  }
  const at = new Date(now).toISOString();
  const {data, error} = await db.from('paris_code_repairs').update({
    transition_guard: {id: repair.id, revision: repair.ledger_revision, from: 'queued',
      run: repair.workflow_run_id ?? null, kind: 'monitor'},
    verification: {...(repair.verification ?? {}),
      queueSweep: {reasonCode: decision.reasonCode, errorCode: decision.errorCode ?? repair.error_code ?? null,
        inputNeeded: decision.inputNeeded ?? null, ageMs: decision.ageMs ?? null,
        ...(decision.tickReason !== undefined ? {tickReason: decision.tickReason} : {}), at}},
    attempt_history: [...(repair.attempt_history ?? []),
      {event: 'queue-sweep-escalated', error: decision.reasonCode, at}],
    updated_at: at,
  }).eq('id', repair.id).eq('status', 'queued')
    .eq('ledger_revision', repair.ledger_revision).eq('attempt_count', repair.attempt_count)
    .select('id').maybeSingle();
  if (error) throw error;
  return data ? 'recorded' : 'stale';
}

/**
 * Execute one sweep pass. `dispatch` is the normal claim path (the
 * platform tick); it is injected so the detector owns the wiring and
 * tests can stand in for it. A dispatch attempt is proven only by
 * re-reading the row: if the row is no longer queued, it was claimed
 * (by this tick or a concurrent one); if it is still queued, the
 * non-claim is escalated with QUEUE_SWEEP_DISPATCH_NOT_CLAIMED and the
 * tick's own returned reason, never retried in a loop inside the pass.
 */
export async function applyQueuedSweep(db, options = {}) {
  const now = options.now ?? Date.now();
  const dispatch = options.dispatch;
  const {data: rows, error} = await db.from('paris_code_repairs')
    .select('id,ledger_revision,status,attempt_count,attempt_history,workflow_run_id,candidate,verification,fingerprint,release_sha,dispatched_at,error_code,priority,created_at,updated_at')
    .eq('status', 'queued').order('created_at', {ascending: true}).limit(500);
  if (error) throw error;
  const plan = planQueuedSweep(rows ?? [], now);
  const report = {...plan, dispatchedIds: [], escalated: [], dispatchAttempts: 0, capacityDeferred: 0};
  let escalations = 0;
  let capacityBlocked = false;
  for (const [index, decision] of plan.decisions.entries()) {
    const repair = rows[index];
    if (decision.action === 'dispatch') {
      if (capacityBlocked) {
        // A previous attempt this pass proved every repair slot is
        // occupied. Do not spend another tick invocation, and do not
        // mislabel the row as not-claimed: defer it by name.
        if (escalations < QUEUE_SWEEP_MAX_ESCALATIONS) {
          const outcome = await stampEscalation(db, repair,
            {...decision, reasonCode: 'QUEUE_SWEEP_CAPACITY_DEFERRED',
             reason: 'Every repair slot was occupied when this pass ran (the claim path reported at-capacity); the row is named here and the next pass retries it when a slot may be free.'}, now);
          report.escalated.push({id: repair.id, reasonCode: 'QUEUE_SWEEP_CAPACITY_DEFERRED', outcome});
          report.capacityDeferred++;
          escalations++;
        }
        continue;
      }
      if (typeof dispatch !== 'function' || report.dispatchAttempts >= QUEUE_SWEEP_MAX_DISPATCH_ATTEMPTS) {
        // No dispatcher wired, or this pass's bounded dispatch budget
        // is spent: the row is still named, never silently left.
        if (escalations < QUEUE_SWEEP_MAX_ESCALATIONS) {
          const outcome = await stampEscalation(db, repair,
            {...decision, reasonCode: 'QUEUE_SWEEP_DISPATCH_DEFERRED',
             reason: 'The sweep\u2019s bounded dispatch budget for this pass is spent (or no dispatcher is wired); the row is named here and the next pass retries it.'}, now);
          report.escalated.push({id: repair.id, reasonCode: 'QUEUE_SWEEP_DISPATCH_DEFERRED', outcome});
          escalations++;
        }
        continue;
      }
      report.dispatchAttempts++;
      const tickResult = await dispatch();
      const {data: after, error: afterError} = await db.from('paris_code_repairs')
        .select('id,status').eq('id', repair.id).maybeSingle();
      if (afterError) throw afterError;
      if (after && after.status !== 'queued') {
        report.dispatchedIds.push(repair.id);
        continue;
      }
      if (tickResult?.atCapacity === true || tickResult?.reason === 'PARIS_REPAIR_AT_CAPACITY') {
        // The claim path never evaluated this row: every slot is
        // occupied. Record the deferral truthfully and stop spending
        // dispatch attempts for the rest of this pass.
        capacityBlocked = true;
        if (escalations < QUEUE_SWEEP_MAX_ESCALATIONS) {
          const outcome = await stampEscalation(db, repair,
            {...decision, reasonCode: 'QUEUE_SWEEP_CAPACITY_DEFERRED',
             reason: 'Every repair slot was occupied when this pass ran (the claim path reported at-capacity); the row is named here and the next pass retries it when a slot may be free.',
             tickReason: tickResult?.reason ?? 'PARIS_REPAIR_AT_CAPACITY'}, now);
          report.escalated.push({id: repair.id, reasonCode: 'QUEUE_SWEEP_CAPACITY_DEFERRED',
            tickReason: tickResult?.reason ?? 'PARIS_REPAIR_AT_CAPACITY', outcome});
          report.capacityDeferred++;
          escalations++;
        }
        continue;
      }
      if (escalations < QUEUE_SWEEP_MAX_ESCALATIONS) {
        const outcome = await stampEscalation(db, repair,
          {...decision, reasonCode: 'QUEUE_SWEEP_DISPATCH_NOT_CLAIMED',
           reason: 'The normal claim path ran and this row is still queued afterwards; the tick\u2019s own reason is recorded with the escalation.',
           tickReason: tickResult?.reason ?? tickResult?.providerStatus ?? null}, now);
        report.escalated.push({id: repair.id, reasonCode: 'QUEUE_SWEEP_DISPATCH_NOT_CLAIMED',
          tickReason: tickResult?.reason ?? null, outcome});
        escalations++;
      }
      continue;
    }
    if (decision.action === 'escalate' && escalations < QUEUE_SWEEP_MAX_ESCALATIONS) {
      const outcome = await stampEscalation(db, repair, decision, now);
      report.escalated.push({id: repair.id, reasonCode: decision.reasonCode, outcome});
      escalations++;
    }
  }
  return report;
}
