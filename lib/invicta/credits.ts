import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { INVICTA_APP_SLUG } from './plans';

/**
 * The two Invicta credit purses (owner ruling, Dec 28, 2026). Regular
 * credits live in the wallet under INVICTA_APP_SLUG ('invicta'); WORK
 * credits — the Browser's purse, spent only when the Browser works
 * outside the app for the customer — live in a second wallet under
 * this slug. The wallet/ledger RPCs are keyed by app_slug, so the two
 * purses are separate balances with separate ledgers by construction:
 * nothing in this module moves value between them, and no caller can
 * spend one purse on the other's work.
 */
export const INVICTA_WORK_CREDIT_APP_SLUG = 'invicta-work';

/**
 * Server-side credit grants for Invicta. Every grant goes through the
 * grant_app_credits RPC, which writes the user_app_credit_ledger row in
 * the same transaction as the balance change — a balance without a ledger
 * row cannot be produced through this module. Fulfillment callers pass an
 * idempotency key (order id / invoice id) so a retried delivery returns
 * the current balance instead of granting twice.
 */
type InvictaCreditGrantInput = {
  userId: string;
  credits: number;
  operation: string;
  source: 'purchase' | 'subscription' | 'trial' | 'adjustment';
  idempotencyKey?: string;
  metadata?: Record<string, unknown>;
};

async function grantCreditsToPurse(
  db: SupabaseClient<any>,
  appSlug: string,
  input: InvictaCreditGrantInput,
): Promise<{ balance: number }> {
  const { data, error } = await db.rpc('grant_app_credits', {
    p_user_id: input.userId,
    p_app_slug: appSlug,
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
export async function grantInvictaCredits(
  db: SupabaseClient<any>,
  input: InvictaCreditGrantInput,
): Promise<{ balance: number }> {
  return grantCreditsToPurse(db, INVICTA_APP_SLUG, input);
}

/** Grant WORK credits (the Browser's purse) — same ledger-backed path. */
export async function grantInvictaWorkCredits(
  db: SupabaseClient<any>,
  input: InvictaCreditGrantInput,
): Promise<{ balance: number }> {
  return grantCreditsToPurse(db, INVICTA_WORK_CREDIT_APP_SLUG, input);
}

type InvictaCreditDebitInput = {
  userId: string;
  credits: number;
  operation: string;
};

async function debitCreditsFromPurse(
  db: SupabaseClient<any>,
  appSlug: string,
  input: InvictaCreditDebitInput,
): Promise<{ success: boolean; balance: number }> {
  const { data, error } = await db.rpc('consume_app_credits', {
    p_user_id: input.userId,
    p_app_slug: appSlug,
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

export async function debitInvictaCredits(
  db: SupabaseClient<any>,
  input: InvictaCreditDebitInput,
): Promise<{ success: boolean; balance: number }> {
  return debitCreditsFromPurse(db, INVICTA_APP_SLUG, input);
}

/**
 * Debit WORK credits (the Browser's purse). success=false at an empty
 * purse — the Browser stops there; the regular purse is never touched.
 */
export async function debitInvictaWorkCredits(
  db: SupabaseClient<any>,
  input: InvictaCreditDebitInput,
): Promise<{ success: boolean; balance: number }> {
  return debitCreditsFromPurse(db, INVICTA_WORK_CREDIT_APP_SLUG, input);
}

async function getPurseBalance(
  db: SupabaseClient<any>,
  userId: string,
  appSlug: string,
): Promise<number> {
  const { data, error } = await db
    .from('user_app_credit_wallets')
    .select('balance')
    .eq('user_id', userId)
    .eq('app_slug', appSlug)
    .maybeSingle();
  if (error) throw new Error(`Invicta credit balance could not be loaded: ${error.message}`);
  return typeof data?.balance === 'number' ? data.balance : 0;
}

export async function getInvictaCreditBalance(
  db: SupabaseClient<any>,
  userId: string,
): Promise<number> {
  return getPurseBalance(db, userId, INVICTA_APP_SLUG);
}

/** The WORK purse balance (the Browser's credits) — never pooled with the regular balance. */
export async function getInvictaWorkCreditBalance(
  db: SupabaseClient<any>,
  userId: string,
): Promise<number> {
  return getPurseBalance(db, userId, INVICTA_WORK_CREDIT_APP_SLUG);
}
