/**
 * lib/ai/runtime/model-readiness.mjs
 *
 * The owned-model readiness record (owner order, Dec 24, 2026: "If it
 * doesn't have a record, it needs a record. Make sure that everything
 * is verified.").
 *
 * The defect this closes: probeOwnedModel() gates every PARIS claim
 * (the repair tick's admission check) and every worker resume, and the
 * owned-model path was PROVEN working from cold on Dec 24, 2026
 * (verify-owned-cpu-access run 51564680999, success under the serving
 * Admin identity) — yet no successful probe ever left a record
 * anywhere. Every reader of the system therefore reported "successful
 * model synchronization recorded: none", indistinguishable from a
 * broken model, because the probe's verdict existed only as a
 * transient return value in the process that ran it.
 *
 * The fix is a WRITER, not a backfill: each gating probe's verdict is
 * mapped here to a ParisObservation and persisted by the caller via
 * recordParisObservation() into paris_runtime_events — the runtime
 * ledger that already exists and is already read by supervision and
 * repair-evidence scans. Records come only from real probes; nothing
 * in this module invents a verdict.
 *
 * The mapping is pure so the worker contract test can pin it without a
 * database: verified -> completed (no error), anything else -> failed
 * with the probe's own status string preserved as the error, so the
 * recorded failure_category/next_action derive from the real probe
 * outcome (authentication_failed, model_unavailable, not_configured,
 * request_failed, ...). A claim-time self-heal (healedAuth) records as
 * the plain completed verdict it produced — the record states that the
 * gate passed, never a synthetic extra success.
 */

export const OWNED_MODEL_READINESS_OPERATION = 'owned-model.readiness';
export const OWNED_MODEL_PROVIDER = 'elevate-owned-cpu';
export const OWNED_MODEL_GPU_PROVIDER = 'elevate-owned-gpu';

/**
 * The provider label names the tier the probe actually verified: a
 * GPU-preference probe that resolved to (or honestly fell back from)
 * the GPU tier records under the GPU label, everything else keeps the
 * CPU label the series has always used (Dec 27, 2026 — before the
 * probe carried its resolved tier, readiness records could never show
 * GPU service even where the GPU tier served).
 *
 * @param {{verified?: boolean, status?: string, healedAuth?: boolean, tier?: string} | null | undefined} health
 * @param {number} durationMs
 * @returns {{operation: string, kind: 'command', status: 'completed' | 'failed', durationMs: number, provider: string, error?: string}}
 */
export function modelReadinessObservation(health, durationMs) {
  const verified = Boolean(health?.verified);
  const observation = {
    operation: OWNED_MODEL_READINESS_OPERATION,
    kind: 'command',
    status: verified ? 'completed' : 'failed',
    durationMs: Number.isFinite(durationMs) ? Math.max(0, Math.round(durationMs)) : 0,
    provider: health?.tier === 'gpu' ? OWNED_MODEL_GPU_PROVIDER : OWNED_MODEL_PROVIDER,
  };
  if (!verified) {
    observation.error = typeof health?.status === 'string' && health.status ? health.status : 'request_failed';
  }
  return observation;
}
