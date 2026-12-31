import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { getInvictaAccess } from './access';
import { readExecutionStop } from '@/lib/platform/execution-stop';
import { evaluateInvictaGradeUpgrade } from './grade-upgrade';
import { INVICTA_APP_SLUG } from './plans';
import { INVICTA_WORK_CREDIT_APP_SLUG } from './credits';
import {
  INVICTA_CREDIT_COSTS,
  INVICTA_WORK_CREDITS_BUY_CTA,
  type InvictaCreditOperation,
} from './credit-policy';

export type InvictaJobGateResult =
  | {
      allowed: true;
      /** Credits debited for this job (0 for admins, who are not metered). */
      charged: number;
      balance: number | null;
      isTrial: boolean;
      // The repo tsconfig runs with strictNullChecks off, which disables
      // discriminant narrowing — the denial fields are declared as
      // always-undefined on the success variant so call sites can read
      // them off the union directly.
      reason?: undefined;
      error?: undefined;
      upgradeUrl?: string;
      buyUrl?: undefined;
    }
  | {
      allowed: false;
      charged: 0;
      balance: number | null;
      isTrial: boolean;
      reason:
        | 'subscription_required'
        | 'trial_expired'
        | 'inactive'
        | 'billing_verification_unavailable'
        | 'trial_scheduled'
        | 'insufficient_credits'
        | 'credit_service_unavailable'
        | 'execution_stopped'
        | 'execution_stop_unavailable';
      error: string;
      upgradeUrl?: string;
      /**
       * The buy-more-credits call to action, set when a Browser job is
       * refused because the WORK purse cannot cover it (owner ruling,
       * Dec 28, 2026): the refusal answers with the pack surface, not
       * a dead end. Regular-purse refusals never carry it — buying
       * regular credits is the pack flow the error copy already names.
       */
      buyUrl?: string;
    };

/**
 * THE enforcement point for Invicta work. Dev Studio / PARIS job creation
 * calls this before any run is created:
 *
 *  1. Entitlement — the caller must hold an active paid Invicta
 *     subscription or an unexpired trial (an expired trial has already
 *     been transitioned to trial_expired by the shared sync, so the
 *     shutoff is enforced here, not by convention).
 *  2. Metering — the job's credit cost is debited through the
 *     consume_app_credits RPC, which row-locks the wallet and writes the
 *     ledger row in the same transaction. Insufficient balance denies
 *     the job before any work runs. Unmetered work is the defect this
 *     gate exists to close.
 *
 * Platform admins bypass metering (they operate the platform itself),
 * mirroring the Website Builder trial gate.
 */
export async function authorizeInvictaStudioJob(
  db: SupabaseClient<any>,
  userId: string,
  operation: InvictaCreditOperation = 'studio_job',
  /**
   * Optional per-job credit cost (Dec 24, 2026): the Invicta app's
   * model/intensity picker prices a job from the PROPOSED rate table
   * (lib/invicta/model-catalog.ts) and passes the resulting cost here.
   * When omitted — every pre-existing caller — the flat policy cost
   * for the operation applies, unchanged. A non-positive or
   * non-integer override is ignored rather than honored, so a bad
   * caller can never make work free or fractional.
   */
  creditCostOverride?: number,
): Promise<InvictaJobGateResult> {
  // The emergency stop is the FIRST gate (Dec 29, 2026): while the
  // 'invicta' scope (or 'global') is stopped, no job is admitted
  // and — critically — no credit moves. The stop binds every
  // caller on this path, admins included: it is the operator's
  // brake, not an entitlement rule. An unreadable control denies
  // the same way an unavailable credit service does (the gate
  // never starts work on an unverified gate).
  const stop = await readExecutionStop(db, 'invicta');
  if (stop.readFailed) {
    return {
      allowed: false,
      charged: 0,
      balance: null,
      isTrial: false,
      reason: 'execution_stop_unavailable',
      error: 'Invicta job control is temporarily unavailable. No work was started and no credits were charged.',
    };
  }
  if (stop.stopped) {
    return {
      allowed: false,
      charged: 0,
      balance: null,
      isTrial: false,
      reason: 'execution_stopped',
      error: 'Invicta job execution is stopped right now by the platform operator. No credits were charged and your job was not started — try again once execution resumes.',
    };
  }

  const access = await getInvictaAccess(userId, db);

  if (access.isAdmin) {
    return { allowed: true, charged: 0, balance: null, isTrial: false };
  }

  if (!access.allowed) {
    return {
      allowed: false,
      charged: 0,
      balance: null,
      isTrial: false,
      reason: access.reason ?? 'subscription_required',
      error:
        access.reason === 'trial_expired'
          ? 'Your Invicta free trial has ended. Subscribe to keep building, or add credits and keep working pay-as-you-go until your balance reaches zero.'
          : access.reason === 'trial_scheduled'
            ? 'Your Invicta free trial is scheduled to begin on launch day.'
            : 'An Invicta subscription or free trial is required to run studio jobs.',
      upgradeUrl: access.upgradeUrl,
    };
  }

  const cost =
    typeof creditCostOverride === 'number' &&
    Number.isInteger(creditCostOverride) &&
    creditCostOverride > 0
      ? creditCostOverride
      : INVICTA_CREDIT_COSTS[operation];
  // Two purses (owner ruling, Dec 28, 2026): a browser_job is the
  // Browser working outside the app, so it debits the WORK purse;
  // every other operation debits the regular purse. The purses never
  // pool — an empty work purse denies the Browser job even when the
  // regular wallet is full, and the regular chatbot and Studio work
  // are never stopped by an empty work purse (they never read it).
  const purseSlug =
    operation === 'browser_job' ? INVICTA_WORK_CREDIT_APP_SLUG : INVICTA_APP_SLUG;
  const { data: consumed, error: consumeError } = await db.rpc('consume_app_credits', {
    p_user_id: userId,
    p_app_slug: purseSlug,
    p_operation: operation,
    p_cost: cost,
  });

  if (consumeError) {
    return {
      allowed: false,
      charged: 0,
      balance: null,
      isTrial: access.status === 'trial',
      reason: 'credit_service_unavailable',
      error: 'Invicta credit check is temporarily unavailable. No work was started.',
      upgradeUrl: access.upgradeUrl,
    };
  }

  const row = Array.isArray(consumed) ? consumed[0] : consumed;
  const allowed = Boolean(row?.success);
  const balance = typeof row?.balance === 'number' ? row.balance : Number(row?.balance ?? 0);

  if (!allowed) {
    return {
      allowed: false,
      charged: 0,
      balance,
      isTrial: access.status === 'trial',
      reason: 'insufficient_credits',
      error:
        operation === 'browser_job'
          ? 'Your Browser work credits are used up. The Browser runs on its own work credits — your regular credits and the chatbot are unaffected.'
          : access.status === 'trial'
            ? 'Your Invicta trial credits are used up. Subscribe or buy a credit pack to keep building.'
            : 'Your Invicta credit balance is too low for this job. Buy a credit pack to keep building.',
      upgradeUrl: access.upgradeUrl,
      buyUrl: operation === 'browser_job' ? INVICTA_WORK_CREDITS_BUY_CTA.url : undefined,
    };
  }

  // Addendum Section 3 seam: the debit just landed in the ledger, so
  // evaluate the grade ceiling now — a paid subscription whose period
  // consumption crossed its grade's ceiling is automatically upgraded
  // one tier. Trials never upgrade (the evaluator no-ops for them).
  // Evaluation must never fail or block work that was already paid for
  // and debited, so its errors are swallowed here; the next successful
  // debit re-evaluates.
  try {
    await evaluateInvictaGradeUpgrade(db, userId);
  } catch {
    // Ceiling evaluation is deferred to the next debit; the job stands.
  }

  return {
    allowed: true,
    charged: cost,
    balance,
    isTrial: access.status === 'trial',
  };
}
