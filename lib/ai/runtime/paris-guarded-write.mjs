/**
 * Self-healing guarded writes to paris_code_repairs (owner ruling,
 * Dec 30, 2026: "We don't want it to name it. We want it to fix it.").
 *
 * A guarded write presents a transition_guard packet built from the
 * row as the writer read it. When the system's own legitimate
 * advancement moves the row between that read and the write, the
 * write is refused even though it is still the correct next step:
 * either the compare-and-swap WHERE misses (0 rows, no error) or the
 * guard trigger raises PARIS_STALE_EXECUTION. Before Dec 30 the
 * machinery only ever named that refusal — a stale element in the
 * error DETAIL, a lost-CAS code at the call site — and the execution
 * died on it: a phase job settled failed, a tick aborted, a prepare
 * checkpoint was lost.
 *
 * This helper is the executing path's answer: on either stale
 * presentation it re-reads the row, verifies the intended write is
 * still the same transition, for the same repair, by the same run,
 * on the same evidence anchors (see the heal gate in
 * applyGuardedParisRepairWrite), rebuilds the values from the FRESH
 * row through the caller's build() callback, and retries — bounded
 * at 3 attempts, the bound recordOwnedParisPrepareFailure already
 * uses. Rebuilding through build() is the point: most guarded values
 * are derived from the snapshot (verification spreads, history
 * appends), so re-presenting a prebuilt values object under a fresh
 * packet would silently overwrite the advancing write's changes.
 *
 * A genuine conflict is still refused, with the ORIGINAL error, so
 * every existing classifier sees exactly what it sees today: a
 * different repair, a terminal row, an illegal transition from the
 * current state, a competing run, a moved release_sha / goal /
 * actor, or evidence (candidate head) that changed under the
 * writer. The database guard remains the sole authority on every
 * attempt: the retry is itself a fully guarded write, so a race
 * inside the heal degrades to another stale presentation and
 * consumes the bounded attempts — it can never produce a write the
 * guard would have refused on a fresh packet. Refusals and bound
 * exhaustion are tagged `parisHealRefused` on the rethrown error so
 * adapters can preserve their own lost-CAS contracts.
 */

const TERMINAL_STATUSES = new Set(['verified', 'failed']);

// Transition legs by packet kind, transcribed from the current
// guard (migration 20261231120000; its status-pair legs are
// byte-identical to 20261229140000 — that landing widened only the
// in-process evidence leg's verification keys and rebase shape,
// which this status-pair table does not model). This table is a
// pre-check only:
// it can decline a retry the guard might have allowed, never allow
// one the guard forbids — the retry write still goes through the
// real trigger, which re-judges every leg.
const LEGAL_TRANSITIONS = Object.freeze({
  monitor: Object.freeze({
    queued: ['dispatched', 'blocked', 'queued', 'failed'],
    dispatched: ['queued', 'blocked'],
    patching: ['blocked'],
    validating: ['validating', 'blocked', 'deploying'],
    deploying: ['deploying', 'verifying', 'blocked', 'verified'],
    verifying: ['verifying', 'blocked', 'verified'],
    blocked: ['queued', 'blocked', 'failed'],
    verified: ['verified'],
  }),
  worker: Object.freeze({
    dispatched: ['patching'],
    patching: ['patching', 'validating', 'blocked'],
    validating: ['validating', 'patching', 'blocked'],
  }),
});

/** The stale element the Dec 29 guard diagnostics name in the
 * error DETAIL, or null when the error is not a stale refusal. */
export function staleExecutionElement(error) {
  if (String(error?.message ?? '') !== 'PARIS_STALE_EXECUTION') return null;
  return /^element=(\w+)/.exec(String(error?.details ?? ''))?.[1] ?? 'unknown';
}

export function isStaleExecution(error) {
  return staleExecutionElement(error) !== null;
}

function healRefusal(error) {
  if (error && typeof error === 'object') error.parisHealRefused = true;
  return error;
}

/**
 * spec = {
 *   id, kind: 'monitor'|'worker', runId (worker: required),
 *   snapshot,                 // row as the caller read it (may be stale)
 *   build: (fresh) => null | { toStatus, values, extraEq?, guardExtra? },
 *   emptyCasCode,             // error message for the 0-rows presentation
 *   selectColumns, maxAttempts = 3,
 *   runPolicy: 'clear',       // monitor writes whose purpose is run clearing
 *   setsReleaseSha,           // the caller's own write sets release_sha
 *   allowTerminalSameStatus,  // e.g. 'verified' for the release-link plan
 *   onHeal?: (info) => void,
 * }
 * Resolves to the written row. Throws the original stale error
 * (tagged parisHealRefused) when the heal gate refuses or the bound
 * is exhausted; rethrows any non-stale error immediately.
 */
export async function applyGuardedParisRepairWrite(db, spec) {
  const maxAttempts = spec.maxAttempts ?? 3;
  const selectColumns = spec.selectColumns ??
    'id,status,ledger_revision,workflow_run_id,updated_at,verification,release_sha,error_code,attempt_count';
  const emptyCasCode = spec.emptyCasCode ?? 'PARIS_REPAIR_SNAPSHOT_STALE';
  let candidate = spec.snapshot;
  let originalError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const built = spec.build(candidate);
    if (!built) throw healRefusal(originalError ?? Error('PARIS_GUARDED_WRITE_REFUSED'));
    const guard = spec.kind === 'worker'
      ? { id: candidate.id, run: spec.runId, revision: candidate.ledger_revision, from: candidate.status, kind: 'worker', ...(built.guardExtra ?? {}) }
      : { id: candidate.id, revision: candidate.ledger_revision, from: candidate.status, run: candidate.workflow_run_id ?? null, kind: spec.kind, ...(built.guardExtra ?? {}) };
    let query = db.from('paris_code_repairs')
      .update({ ...built.values, transition_guard: guard, updated_at: new Date().toISOString() })
      .eq('id', spec.id).eq('status', candidate.status)
      .eq('ledger_revision', candidate.ledger_revision);
    for (const [column, value] of built.extraEq ?? []) query = query.eq(column, value);
    if (spec.kind === 'worker') {
      // An owned row is fenced to its run; a not-yet-claimed row
      // (the claim write itself) is fenced to the unclaimed state.
      query = candidate.workflow_run_id == null
        ? query.is('workflow_run_id', null)
        : query.eq('workflow_run_id', spec.runId);
    }
    const { data, error } = await query.select(selectColumns).maybeSingle();
    if (!error && data) return data;
    if (error && !isStaleExecution(error)) throw error;
    originalError ??= error ?? Error(emptyCasCode);
    if (attempt === maxAttempts) throw healRefusal(originalError);
    // --- heal gate: re-read and prove the write is still the same
    // transition, for the same repair, by the same run, on the same
    // anchors. Anything else is a conflict about substance, and
    // substance conflicts keep today's refusal.
    const { data: fresh, error: readError } = await db.from('paris_code_repairs')
      .select('*').eq('id', spec.id).maybeSingle();
    if (readError) throw readError;
    if (!fresh || fresh.id !== spec.snapshot.id) throw healRefusal(originalError);
    // The ledger must have ADVANCED past the caller's read. An equal
    // revision means the packet itself was malformed (the Dec 29
    // missing-run failure mode), not raced — rebuilding from the
    // same row would loop on the same defect.
    if (!(fresh.ledger_revision > spec.snapshot.ledger_revision)) throw healRefusal(originalError);
    if (TERMINAL_STATUSES.has(fresh.status) &&
        !(spec.allowTerminalSameStatus === fresh.status && built.toStatus === fresh.status))
      throw healRefusal(originalError);
    if (spec.snapshot.goal !== undefined && fresh.goal !== spec.snapshot.goal) throw healRefusal(originalError);
    if (spec.snapshot.actor_id !== undefined && fresh.actor_id !== spec.snapshot.actor_id) throw healRefusal(originalError);
    if (!spec.setsReleaseSha && spec.snapshot.release_sha !== undefined &&
        fresh.release_sha !== spec.snapshot.release_sha) throw healRefusal(originalError);
    if (spec.kind === 'worker') {
      if (built.toStatus === 'patching' && spec.snapshot.status === 'dispatched') {
        // The claim itself: the row must be unclaimed, or already
        // claimed by THIS run (the already-landed case — return the
        // fresh row as success without a second write).
        if (fresh.workflow_run_id != null && fresh.workflow_run_id !== spec.runId) throw healRefusal(originalError);
        if (fresh.status === 'patching' && fresh.workflow_run_id === spec.runId) {
          return { id: fresh.id, status: fresh.status, ledger_revision: fresh.ledger_revision, workflow_run_id: fresh.workflow_run_id, alreadyApplied: true };
        }
      } else if (fresh.workflow_run_id !== spec.runId) {
        throw healRefusal(originalError);
      }
    } else if (spec.runPolicy !== 'clear' && spec.snapshot.workflow_run_id !== undefined &&
               fresh.workflow_run_id !== spec.snapshot.workflow_run_id) {
      throw healRefusal(originalError);
    }
    const next = spec.build(fresh);
    if (!next) throw healRefusal(originalError);
    if (!LEGAL_TRANSITIONS[spec.kind]?.[fresh.status]?.includes(next.toStatus)) throw healRefusal(originalError);
    const info = {
      repairId: spec.id,
      element: staleExecutionElement(error) ?? 'cas',
      kind: spec.kind,
      fromRevision: spec.snapshot.ledger_revision,
      toRevision: fresh.ledger_revision,
      fromStatus: spec.snapshot.status,
      freshStatus: fresh.status,
      intendedTo: next.toStatus,
      attempt: attempt + 1,
    };
    console.info('PARIS_STALE_EXECUTION_HEALED', info);
    try { await spec.onHeal?.(info); } catch { /* telemetry never blocks the write */ }
    candidate = fresh;
  }
  throw healRefusal(originalError ?? Error('PARIS_STALE_EXECUTION'));
}
