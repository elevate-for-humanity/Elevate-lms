import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { inspectCustomerWorkspace, type CustomerScope } from './customer-workspace-inspection';

export async function runInvictaWorkspaceInspection(db: SupabaseClient, runId: string) {
  const { data: claim, error } = await db.rpc('claim_invicta_workspace_inspection_v1', { p_run_id: runId });
  if (error) throw new Error('INVICTA_INSPECTION_CLAIM_FAILED');
  if (!claim) return { runId, outcome: 'already_claimed' as const };
  // Lease heartbeat (PARIS lease pattern, Dec 25 2026 — the cure
  // migration 20261225210000 established for repairs, applied to this
  // claim by migration 20261225233000): the claim lease is two
  // minutes and the provider read below can outlive it on a cold
  // path, so the worker renews its live lease while it works. An
  // expired lease then means a dead worker, never a slow one — and
  // a dead worker's claim is re-claimed by the next drain pass with
  // the expiry recorded on the run. Best-effort by design: a failed
  // heartbeat simply lets the lease lapse into that same reclaimer.
  const heartbeat = setInterval(() => {
    void db.rpc('heartbeat_invicta_workspace_inspection_v1', {
      p_run_id: runId, p_token: claim.token,
    }).then(() => undefined, () => undefined);
  }, 30_000);
  (heartbeat as unknown as { unref?: () => void }).unref?.();
  try {
    let evidence: Record<string, unknown> | null = null;
    let failure: string | null = null;
    try {
      const { getConnectionCredentialForUser } = await import('@/lib/connections/service');
      evidence = await inspectCustomerWorkspace(claim.scope as CustomerScope, {
        credential: (userId, provider) => getConnectionCredentialForUser({ userId, provider }),
        fetch,
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '';
      failure = /^INVICTA_[A-Z0-9_]{1,70}$/.test(message) ? message : 'INVICTA_PROVIDER_READ_FAILED';
    }
    const { data: settled, error: settleError } = await db.rpc('finish_invicta_workspace_inspection_v1', {
      p_run_id: runId, p_token: claim.token, p_evidence: evidence, p_error: failure,
    });
    if (settleError) throw new Error('INVICTA_INSPECTION_SETTLE_FAILED');
    if (settled !== true) return { runId, outcome: 'checkpoint_stale' as const };
    return { runId, outcome: failure ? 'error' as const : 'observed' as const, ...(failure ? { detail: failure } : {}) };
  } finally {
    clearInterval(heartbeat);
  }
}
