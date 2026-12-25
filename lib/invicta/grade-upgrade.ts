import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  INVICTA_ADDENDUM_TYPE,
  INVICTA_ADDENDUM_VERSION,
  invictaGradeForPlan,
} from './addendum';
import { getInvictaCreditBalance } from './credits';
import { grantInvictaMonthlyCredits } from './fulfillment';
import { getInvictaPlan, INVICTA_APP_SLUG } from './plans';

/** Ledger operation that records an automatic grade upgrade. */
export const INVICTA_GRADE_UPGRADE_OPERATION = 'grade_auto_upgrade';

export interface InvictaGradeUpgradeResult {
  upgraded: boolean;
  reason?:
    | 'not_paid_subscription'
    | 'no_grade'
    | 'top_grade'
    | 'no_period'
    | 'already_upgraded_this_period'
    | 'below_ceiling';
  fromPlan?: string;
  toPlan?: string;
  consumption?: number;
  ceiling?: number;
}

type LedgerRow = {
  operation: string | null;
  credits_delta: number | string | null;
  metadata: Record<string, unknown> | null;
};

/**
 * The grade-ceiling mechanic of the Invicta User Agreement Addendum
 * (lib/invicta/addendum.ts, Section 3), evaluated at ONE seam: after a
 * successful credit debit in authorizeInvictaStudioJob (job-gate.ts),
 * which is where paid consumption lands in the ledger.
 *
 * Meter: the subscription's credit CONSUMPTION in its current period —
 * the negative rows of user_app_credit_ledger (debits written by the
 * consume_app_credits RPC) whose created_at falls inside the
 * subscription's current_period_start / current_period_end window.
 *
 * Trigger: consumption STRICTLY OVER the current grade's ceiling (the
 * plan's included monthly credits, per the addendum's grade map).
 *
 * On crossing, with a next grade available:
 *  - the subscription's plan is swapped to the next tier in
 *    user_app_subscriptions (access and limits follow the plan);
 *  - the new tier's FULL monthly allowance is granted through the
 *    existing fulfillment grant path (grantInvictaMonthlyCredits) —
 *    that path grants a plan's full allowance keyed by an idempotency
 *    key, and no difference-grant path exists in the fulfillment code,
 *    so the full allowance is the grant the machinery supports cleanly;
 *  - a ledger event is recorded with operation 'grade_auto_upgrade',
 *    credits_delta 0 (the credits themselves arrive through the grant
 *    above, with their own ledger row), citing this addendum by type
 *    and version, the from/to plans and grades, the consumption, and
 *    the ceiling. That row is ALSO the idempotency guard: at most one
 *    upgrade per (subscription, period, from-plan) — a repeat
 *    evaluation in the same period finds the row and no-ops. A later
 *    crossing of the NEW grade's ceiling in the same period is a
 *    different from-plan, so the next step can still fire — one tier
 *    per evaluation.
 *
 * Trial subscriptions have no grade and never upgrade (the trial
 * allowance of 25 is below the Basic ceiling of 60). Enterprise Grade
 * is the top grade: no next tier, no upgrade, no error — usage
 * continues via credit packs.
 *
 * PRICE / PROVIDER-BILLING CONFLICT (flagged for Elizabeth, not improvised
 * here): subscriptions are synced FROM QuickBooks/PayPal provider state
 * and there is no provider-side plan-change path in the commerce code,
 * so this mechanic deliberately performs the DB-side upgrade only —
 * access, credits, ledger, visibility. Consistent with the addendum's
 * Section 3 disclosure, NO charge is made at upgrade time; the new
 * grade's price applies from the next renewal. Whether the recurring
 * sweep bills the upgraded plan at renewal is the provider-billing leg
 * still to be decided (options in the delivery report).
 */
export async function evaluateInvictaGradeUpgrade(
  db: SupabaseClient<any>,
  userId: string,
): Promise<InvictaGradeUpgradeResult> {
  const { data: subscription, error: subError } = await db
    .from('user_app_subscriptions')
    .select('id, plan, status, current_period_start, current_period_end')
    .eq('user_id', userId)
    .eq('app_slug', INVICTA_APP_SLUG)
    .maybeSingle();
  if (subError) {
    throw new Error(`Invicta grade evaluation could not load the subscription: ${subError.message}`);
  }
  if (!subscription || subscription.status !== 'active') {
    return { upgraded: false, reason: 'not_paid_subscription' };
  }

  const grade = invictaGradeForPlan(String(subscription.plan || ''));
  if (!grade) return { upgraded: false, reason: 'no_grade' };
  if (!grade.nextPlanSlug) {
    return { upgraded: false, reason: 'top_grade', ceiling: grade.creditCeiling };
  }

  const periodStart = subscription.current_period_start
    ? String(subscription.current_period_start)
    : null;
  if (!periodStart) return { upgraded: false, reason: 'no_period' };
  const periodEnd = subscription.current_period_end
    ? String(subscription.current_period_end)
    : null;

  let ledgerQuery = db
    .from('user_app_credit_ledger')
    .select('operation, credits_delta, metadata')
    .eq('user_id', userId)
    .eq('app_slug', INVICTA_APP_SLUG)
    .gte('created_at', periodStart);
  if (periodEnd) ledgerQuery = ledgerQuery.lt('created_at', periodEnd);
  const { data: ledgerRows, error: ledgerError } = await ledgerQuery;
  if (ledgerError) {
    throw new Error(`Invicta grade evaluation could not read the credit ledger: ${ledgerError.message}`);
  }
  const rows = (ledgerRows ?? []) as LedgerRow[];

  const alreadyUpgraded = rows.some(
    (row) =>
      row.operation === INVICTA_GRADE_UPGRADE_OPERATION &&
      row.metadata?.from_plan === grade.planSlug &&
      row.metadata?.subscription_period_start === periodStart,
  );
  if (alreadyUpgraded) {
    return { upgraded: false, reason: 'already_upgraded_this_period' };
  }

  const consumption = rows.reduce((total, row) => {
    const delta = Number(row.credits_delta ?? 0);
    return delta < 0 ? total - delta : total;
  }, 0);

  if (consumption <= grade.creditCeiling) {
    return {
      upgraded: false,
      reason: 'below_ceiling',
      consumption,
      ceiling: grade.creditCeiling,
    };
  }

  const nextPlan = await getInvictaPlan(db, grade.nextPlanSlug);
  if (!nextPlan) {
    throw new Error(`Invicta plan ${grade.nextPlanSlug} is not in the catalog.`);
  }
  const nextGrade = invictaGradeForPlan(nextPlan.slug);

  const { error: updateError } = await db
    .from('user_app_subscriptions')
    .update({ plan: nextPlan.slug, updated_at: new Date().toISOString() })
    .eq('id', subscription.id);
  if (updateError) {
    throw new Error(`Invicta grade upgrade could not swap the plan: ${updateError.message}`);
  }

  await grantInvictaMonthlyCredits(db, {
    userId,
    planSlug: nextPlan.slug,
    idempotencyKey: `invicta-grade-upgrade:${subscription.id}:${periodStart}:${grade.planSlug}`,
  });

  const balance = await getInvictaCreditBalance(db, userId);
  const { error: eventError } = await db.from('user_app_credit_ledger').insert({
    user_id: userId,
    app_slug: INVICTA_APP_SLUG,
    operation: INVICTA_GRADE_UPGRADE_OPERATION,
    credits_delta: 0,
    balance_after: balance,
    source: 'subscription',
    metadata: {
      addendum_type: INVICTA_ADDENDUM_TYPE,
      addendum_version: INVICTA_ADDENDUM_VERSION,
      from_plan: grade.planSlug,
      to_plan: nextPlan.slug,
      from_grade: grade.grade,
      to_grade: nextGrade?.grade ?? null,
      subscription_period_start: periodStart,
      consumption,
      ceiling: grade.creditCeiling,
      price_effect: 'next_renewal',
    },
  });
  if (eventError) {
    throw new Error(`Invicta grade upgrade event could not be recorded: ${eventError.message}`);
  }

  return {
    upgraded: true,
    fromPlan: grade.planSlug,
    toPlan: nextPlan.slug,
    consumption,
    ceiling: grade.creditCeiling,
  };
}
