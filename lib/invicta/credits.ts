import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { INVICTA_APP_SLUG } from './plans';

/**
 * Server-side credit grants for Invicta. Every grant goes through the
 * grant_app_credits RPC, which writes the user_app_credit_ledger row in
 * the same transaction as the balance change — a balance without a ledger
 * row cannot be produced through this module. Fulfillment callers pass an
 * idempotency key (order id / invoice id) so a retried delivery returns
 * the current balance instead of granting twice.
 */
export async function grantInvictaCredits(
  db: SupabaseClient<any>,
  input: {
    userId: string;
    credits: number;
    operation: string;
    source: 'purchase' | 'subscription' | 'trial' | 'adjustment';
    idempotencyKey?: string;
    metadata?: Record<string, unknown>;
  },
): Promise<{ balance: number }> {
  const { data, error } = await db.rpc('grant_app_credits', {
    p_user_id: input.userId,
    p_app_slug: INVICTA_APP_SLUG,
    p_credits: input.credits,
    p_operation: input.operation,
    p_source: input.source,
    p_metadata: input.metadata ?? {},
    p_idempotency_key: input.idempotencyKey ?? null,
  });
  if (error) {
    throw new Error(`Invicta credit grant failed: ${error.message}`);
  }
  return { balance: typeof data === 'number' ? data : Number(data ?? 0) };
}

/**
 * Server-side credit debit for Invicta — the same consume_app_credits
 * RPC authorizeInvictaStudioJob (job-gate.ts) debits job costs
 * through, so every debit lands in user_app_credit_ledger in the same
 * transaction as the balance change, on the same path. Callers that
 * charge only on success (e.g. media generation) call this AFTER the
 * work exists; the RPC row-locks the wallet, so its verdict is the
 * authoritative one. A thrown error means the credit service itself
 * failed (no debit was written); success=false means the balance
 * could not cover the cost (also no debit).
 */
export async function debitInvictaCredits(
  db: SupabaseClient<any>,
  input: {
    userId: string;
    credits: number;
    operation: string;
  },
): Promise<{ success: boolean; balance: number }> {
  const { data, error } = await db.rpc('consume_app_credits', {
    p_user_id: input.userId,
    p_app_slug: INVICTA_APP_SLUG,
    p_operation: input.operation,
    p_cost: input.credits,
  });
  if (error) {
    throw new Error(`Invicta credit debit failed: ${error.message}`);
  }
  const row = Array.isArray(data) ? data[0] : data;
  return {
    success: Boolean(row?.success),
    balance: typeof row?.balance === 'number' ? row.balance : Number(row?.balance ?? 0),
  };
}

export async function getInvictaCreditBalance(
  db: SupabaseClient<any>,
  userId: string,
): Promise<number> {
  const { data, error } = await db
    .from('user_app_credit_wallets')
    .select('balance')
    .eq('user_id', userId)
    .eq('app_slug', INVICTA_APP_SLUG)
    .maybeSingle();
  if (error) throw new Error(`Invicta credit balance could not be loaded: ${error.message}`);
  return typeof data?.balance === 'number' ? data.balance : 0;
}
