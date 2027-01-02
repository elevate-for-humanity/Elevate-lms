import {isProviderConfirmationSnapshot, PROVIDER_CONFIRMATION_REASON} from './own-engine/provider-confirmation.mjs';

/** Owner policy (Elizabeth Greene, 2026-12-10): corrective PARIS repairs do
 * not wait on a person. Dispatch, execution, checkpointing and verification
 * of an in-policy corrective repair proceed automatically; the approval is
 * granted BY POLICY and recorded as an automatic approval with its evidence,
 * never requested from a human approver.
 *
 * The one pending "approval" this policy retires is the provider-generated
 * confirmation wait (PROVIDER_CONFIRMATION_REASON): it is not a human
 * decision at all, and the human approval endpoint refuses exactly these
 * tasks outright (OWN_ENGINE_PROVIDER_RETIRED), so requiring it deadlocked
 * the repair — the system demanded an approval it would never accept.
 *
 * This policy changes nothing else. It does NOT apply when:
 * - the pending approval carries any other reason (a real human review gate),
 * - the approval was rejected, or no confirmed start receipt exists,
 * - task ownership does not match the canonical repair shape
 *   (isProviderConfirmationSnapshot enforces all of these),
 * - proceeding would wake a paused sandbox (resuming paid execution still
 *   requires a recorded approval — enforced by the caller), or
 * - terminal output would be admitted (admission still requires the approval
 *   resolved on the task record itself; see paris-own-engine-repair.mjs). */
export const PARIS_AUTO_APPROVAL_POLICY = 'paris-corrective-repair-auto-approval-v1';

/** Returns the recorded automatic-approval evidence for an in-policy
 * corrective repair task, or null when the task must keep waiting for a
 * recorded approval. Pure: the caller decides how to persist the record. */
export function evaluateCorrectiveRepairAutoApproval(task, now = Date.now()) {
  if (!isProviderConfirmationSnapshot(task)) return null;
  return {
    decision: 'auto_approved',
    policy: PARIS_AUTO_APPROVAL_POLICY,
    basis: 'provider-confirmation-wait',
    approvalReason: PROVIDER_CONFIRMATION_REASON,
    taskId: task?.id ?? null,
    correlationId: task?.correlation_id ?? null,
    decidedAt: new Date(now).toISOString(),
  };
}
