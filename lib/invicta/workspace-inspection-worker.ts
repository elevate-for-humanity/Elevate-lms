import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { inspectCustomerWorkspace, type CustomerScope } from './customer-workspace-inspection';

export async function runInvictaWorkspaceInspection(db: SupabaseClient, runId: string) {
  const { data: claim, error } = await db.rpc('claim_invicta_workspace_inspection_v1', { p_run_id: runId });
  if (error) throw new Error('INVICTA_INSPECTION_CLAIM_FAILED');
  if (!claim) return { runId, outcome: 'already_claimed' as const };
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
}
