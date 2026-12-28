import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { getInvictaPlan, INVICTA_APP_SLUG, type InvictaPlan } from './plans';
import {
  INVICTA_WORK_CREDIT_APP_SLUG,
  getInvictaCreditBalance,
  getInvictaWorkCreditBalance,
  grantInvictaCredits,
  grantInvictaWorkCredits,
} from './credits';

/**
 * The two credit rhythms for Pro and Business (owner rulings,
 * Dec 28, 2026), and the zero-work-credit buy prompt.
 *
 * MONTHLY ANNIVERSARY — already the product's mechanism, unchanged
 * here: each paid monthly invoice grants the plan's full allotment
 * (Pro 250 / Business 700 regular credits) through
 * grantInvictaMonthlyCredits (lib/invicta/fulfillment.ts). That grant
 * ADDS the full figure on top of whatever balance exists — it does
 * not reset the balance and it is not capped — exactly once per paid
 * invoice, keyed by the invoice id.
 *
 * WEEKLY REPLENISH — this module: between anniversaries, once a week,
 * a Pro or Business account's balances are refilled UP TO 25 credits
 * per purse — "they'll get 25 credits back each week to work with."
 * Difference only: a balance of 5 receives 20; a balance at or above
 * 25 receives nothing, and a replenish never cuts a balance down, so
 * anniversary credits and purchased pack credits are never taken
 * away by it. The 25 is a per-plan, per-purse catalog setting
 * (subscription_plans.limits weekly_refill_to / work_weekly_
 * refill_to, read through lib/invicta/plans.ts) — changing the
 * figure is a catalog update, not a code change. Personal (the
 * regular tier) does NOT replenish ("only for Pro users — and
 * anything above Pro"), and trial accounts never replenish: the
 * trial grant (20 regular + 5 work) is one-time.
 *
 * The cycle is anchored on the account's own subscription period
 * start, so every account's week turns on its own anniversary rhythm.
 * A week can never pay twice: the grant for a (account, purse, week)
 * carries an idempotency key, the processor checks the ledger for
 * that key before granting, and grant_app_credits itself returns the
 * current balance instead of granting when the key already exists.
 * The processor is therefore safe to run daily — it pays an account
 * only when that account's week has turned and that week is unpaid.
 *
 * THE ALERT: when a replenish actually adds credits, the processor
 * writes one row to public.invicta_credit_alerts — the in-product
 * alert the customer sees — stating what was added to each purse and
 * when the next weekly replenish comes. The account surface also
 * carries the next replenish date at all times (the account route),
 * so the date is answerable in-product even in a week when nothing
 * needed adding.
 *
 * ZERO WORK CREDITS: when the work purse reaches zero the customer
 * is prompted to buy more work credits (INVICTA_WORK_CREDITS_BUY_CTA,
 * lib/invicta/credit-policy.ts) — on a Browser attempt the gates
 * answer with that call to action, and in the Studio the prompt
 * shows when the purse is empty for a customer who has used the
 * Browser. The chatbot and regular work are never affected.
 */

export const INVICTA_REPLENISH_PLANS: readonly string[] = [
  'invicta-pro',
  'invicta-business',
];

export const INVICTA_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export type InvictaReplenishCycle = {
  /** The account's anchor: its subscription period start. */
  anchor: Date;
  /** Whole weeks completed since the anchor. */
  completedWeeks: number;
  /** True once at least one full week has passed since the anchor. */
  due: boolean;
  /** Stable identifier for the current cycle, e.g. 'w3'. */
  weekKey: string;
  /** When the NEXT weekly replenish falls for this account. */
  nextReplenishAt: Date;
};

export function invictaReplenishCycle(
  periodStartISO: string | null | undefined,
  now: Date,
): InvictaReplenishCycle | null {
  if (!periodStartISO) return null;
  const anchorMs = new Date(periodStartISO).getTime();
  if (!Number.isFinite(anchorMs)) return null;
  const completedWeeks = Math.floor((now.getTime() - anchorMs) / INVICTA_WEEK_MS);
  return {
    anchor: new Date(anchorMs),
    completedWeeks,
    due: completedWeeks >= 1,
    weekKey: `w${completedWeeks}`,
    nextReplenishAt: new Date(anchorMs + (Math.max(completedWeeks, 0) + 1) * INVICTA_WEEK_MS),
  };
}

/** The refill-to-figure difference: what a replenish adds, never below zero, never a cut. */
export function invictaRefillDifference(balance: number, refillTo: number): number {
  return refillTo > balance ? refillTo - balance : 0;
}

/**
 * The balance-hit half of the buy prompt: the work purse is empty for
 * a customer who has used the Browser (their credits ran out — the
 * trial's five, or a replenished purse spent down). A customer who
 * has never run the Browser is not prompted about a purse they have
 * never touched. The Studio mirrors this predicate client-side (this
 * module is server-only), exactly as it mirrors
 * shouldPromptTakeAwayUpgrade.
 */
export function shouldPromptBuyWorkCredits(input: {
  workCreditBalance: number;
  hasUsedBrowser: boolean;
}): boolean {
  return input.hasUsedBrowser && input.workCreditBalance <= 0;
}

const NEXT_DATE_FORMAT = new Intl.DateTimeFormat('en-US', {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

/** The alert's words — plain language, the actual amounts, the next date. Nothing cute. */
export function invictaReplenishAlertMessage(input: {
  regularAdded: number;
  workAdded: number;
  regularBalanceAfter: number;
  workBalanceAfter: number;
  regularRefillTo: number;
  workRefillTo: number;
  nextReplenishAt: Date;
}): string {
  const regular =
    input.regularAdded > 0
      ? `We added ${input.regularAdded} regular credits, bringing your regular balance to ${input.regularBalanceAfter}.`
      : `Your regular balance is ${input.regularBalanceAfter}, at or above your weekly ${input.regularRefillTo}, so no regular credits were added.`;
  const work =
    input.workAdded > 0
      ? `We added ${input.workAdded} work credits for the Browser, bringing your work credit balance to ${input.workBalanceAfter}.`
      : `Your work credit balance is ${input.workBalanceAfter}, at or above your weekly ${input.workRefillTo}, so no work credits were added.`;
  return `Your weekly credits have been added. ${regular} ${work} Your next weekly replenish is on ${NEXT_DATE_FORMAT.format(input.nextReplenishAt)}.`;
}

type SubscriptionRow = {
  user_id: string;
  plan: string;
  status: string;
  current_period_start: string | null;
  current_period_end: string | null;
};

async function alreadyReplenished(
  db: SupabaseClient<any>,
  userId: string,
  purseSlug: string,
  idempotencyKey: string,
): Promise<boolean> {
  const { data } = await db
    .from('user_app_credit_ledger')
    .select('operation')
    .eq('user_id', userId)
    .eq('app_slug', purseSlug)
    .contains('metadata', { idempotency_key: idempotencyKey })
    .limit(1)
    .maybeSingle();
  return Boolean(data);
}

type AccountOutcome = 'replenished' | 'not_due' | 'inactive' | 'no_refill_figure';

async function replenishAccount(
  db: SupabaseClient<any>,
  sub: SubscriptionRow,
  plan: InvictaPlan,
  now: Date,
): Promise<{ outcome: AccountOutcome; alertCreated: boolean }> {
  const periodEndMs = sub.current_period_end ? new Date(sub.current_period_end).getTime() : NaN;
  if (!Number.isFinite(periodEndMs) || periodEndMs <= now.getTime()) {
    return { outcome: 'inactive', alertCreated: false };
  }
  const cycle = invictaReplenishCycle(sub.current_period_start, now);
  if (!cycle || !cycle.due) return { outcome: 'not_due', alertCreated: false };
  if (plan.weeklyRefillTo <= 0 && plan.workWeeklyRefillTo <= 0) {
    return { outcome: 'no_refill_figure', alertCreated: false };
  }

  const anchorDay = cycle.anchor.toISOString().slice(0, 10);
  const purses = [
    {
      kind: 'regular' as const,
      slug: INVICTA_APP_SLUG,
      refillTo: plan.weeklyRefillTo,
      balance: () => getInvictaCreditBalance(db, sub.user_id),
      grant: (credits: number, idempotencyKey: string) =>
        grantInvictaCredits(db, {
          userId: sub.user_id,
          credits,
          operation: 'weekly_credit_replenish',
          source: 'subscription',
          idempotencyKey,
          metadata: { plan_slug: plan.slug, week_key: cycle.weekKey, refill_to: plan.weeklyRefillTo, purse: 'regular' },
        }),
    },
    {
      kind: 'work' as const,
      slug: INVICTA_WORK_CREDIT_APP_SLUG,
      refillTo: plan.workWeeklyRefillTo,
      balance: () => getInvictaWorkCreditBalance(db, sub.user_id),
      grant: (credits: number, idempotencyKey: string) =>
        grantInvictaWorkCredits(db, {
          userId: sub.user_id,
          credits,
          operation: 'weekly_credit_replenish',
          source: 'subscription',
          idempotencyKey,
          metadata: { plan_slug: plan.slug, week_key: cycle.weekKey, refill_to: plan.workWeeklyRefillTo, purse: 'work' },
        }),
    },
  ];

  const added: Record<'regular' | 'work', number> = { regular: 0, work: 0 };
  for (const purse of purses) {
    if (purse.refillTo <= 0) continue;
    const idempotencyKey =
      `invicta-weekly-replenish:${sub.user_id}:${anchorDay}:${cycle.weekKey}:${purse.kind}`;
    // One payment per (account, purse, week): if this week's grant is
    // already on the ledger, the week is paid — even if the customer
    // has spent the balance down again since.
    if (await alreadyReplenished(db, sub.user_id, purse.slug, idempotencyKey)) continue;
    const balance = await purse.balance();
    const difference = invictaRefillDifference(balance, purse.refillTo);
    if (difference <= 0) continue;
    await purse.grant(difference, idempotencyKey);
    added[purse.kind] = difference;
  }

  let alertCreated = false;
  if (added.regular + added.work > 0) {
    const [regularBalanceAfter, workBalanceAfter] = await Promise.all([
      getInvictaCreditBalance(db, sub.user_id),
      getInvictaWorkCreditBalance(db, sub.user_id),
    ]);
    const message = invictaReplenishAlertMessage({
      regularAdded: added.regular,
      workAdded: added.work,
      regularBalanceAfter,
      workBalanceAfter,
      regularRefillTo: plan.weeklyRefillTo,
      workRefillTo: plan.workWeeklyRefillTo,
      nextReplenishAt: cycle.nextReplenishAt,
    });
    const { error: alertError } = await db.from('invicta_credit_alerts').insert({
      user_id: sub.user_id,
      kind: 'weekly_replenish',
      message,
      regular_added: added.regular,
      work_added: added.work,
      regular_balance_after: regularBalanceAfter,
      work_balance_after: workBalanceAfter,
      next_replenish_at: cycle.nextReplenishAt.toISOString(),
      week_key: cycle.weekKey,
    });
    if (alertError) {
      // The credits are on the ledger (the money truth); the alert is
      // the customer's receipt for them. A failed insert is logged,
      // never hidden, and does not roll the grants back.
      logger.error('[invicta/replenish] alert insert failed', new Error(alertError.message), {
        userId: sub.user_id,
        weekKey: cycle.weekKey,
      });
    } else {
      alertCreated = true;
    }
  }

  return { outcome: 'replenished', alertCreated };
}

export type InvictaWeeklyReplenishSummary = {
  examined: number;
  replenished: number;
  alertsCreated: number;
  skippedNotDue: number;
  errors: number;
};

/**
 * One processor pass over every active Pro / Business subscription.
 * Safe to run daily (or more often): an account is paid only when its
 * own week has turned and that week's grant is not already on its
 * ledger. One account's failure never stops the pass.
 */
export async function runInvictaWeeklyReplenish(
  db: SupabaseClient<any>,
  now: Date = new Date(),
): Promise<InvictaWeeklyReplenishSummary> {
  const summary: InvictaWeeklyReplenishSummary = {
    examined: 0,
    replenished: 0,
    alertsCreated: 0,
    skippedNotDue: 0,
    errors: 0,
  };
  const { data, error } = await db
    .from('user_app_subscriptions')
    .select('user_id, plan, status, current_period_start, current_period_end')
    .eq('app_slug', INVICTA_APP_SLUG)
    .eq('status', 'active')
    .in('plan', [...INVICTA_REPLENISH_PLANS]);
  if (error) {
    throw new Error(`Invicta weekly replenish could not load subscriptions: ${error.message}`);
  }
  const subs = (data ?? []) as SubscriptionRow[];

  // The plan catalog is read once per plan, not once per account.
  const plans = new Map<string, InvictaPlan | null>();
  for (const slug of INVICTA_REPLENISH_PLANS) {
    plans.set(slug, await getInvictaPlan(db, slug).catch(() => null));
  }

  for (const sub of subs) {
    summary.examined += 1;
    try {
      const plan = plans.get(sub.plan);
      if (!plan) {
        summary.errors += 1;
        logger.error('[invicta/replenish] plan missing from catalog', new Error(`plan ${sub.plan} not in catalog`), {
          userId: sub.user_id,
        });
        continue;
      }
      const { outcome, alertCreated } = await replenishAccount(db, sub, plan, now);
      if (outcome === 'replenished') summary.replenished += 1;
      if (outcome === 'not_due') summary.skippedNotDue += 1;
      if (alertCreated) summary.alertsCreated += 1;
    } catch (cause) {
      summary.errors += 1;
      logger.error('[invicta/replenish] account replenish failed', cause, { userId: sub.user_id });
    }
  }
  return summary;
}
