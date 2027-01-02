import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Invicta plan catalog — read from the DB-backed subscription foundation
 * (public.subscription_plans, seeded by
 * 20261223210000_invicta_commerce.sql). This module deliberately carries
 * NO prices: the database is the one canonical source for Invicta tiers
 * (Personal $20 / Pro $60 / Invicta Business $120), so a price change is a
 * catalog update, never a code edit, and no second list can drift.
 */

export const INVICTA_APP_SLUG = 'invicta';

export interface InvictaPlan {
  slug: string;
  name: string;
  priceMonthly: number;
  priceCents: number;
  /** Monthly credit allowance granted on verified subscription payment. */
  creditsMonthly: number;
  /**
   * Weekly replenish figure for the REGULAR purse (owner rulings,
   * Dec 28, 2026): once a week the balance is refilled up to this
   * figure — difference only, never stacking past it, never cutting
   * a balance down. Carried on the plan record (limits.weekly_
   * refill_to) so the figure is a catalog setting, not a code edit.
   * 0 = the plan carries no weekly replenish (Personal, trial).
   */
  weeklyRefillTo: number;
  /** Weekly replenish figure for the WORK purse — same rule, its own setting (limits.work_weekly_refill_to). */
  workWeeklyRefillTo: number;
  parallelSessions: number | null;
  codebaseRepos: number | null;
  replayRetentionDays: number | null;
  liveApps: number | null;
  pooledCredits: boolean;
}

type PlanRow = {
  slug: string;
  name: string;
  monthly_price: number | string;
  limits: Record<string, unknown> | null;
  active: boolean;
};

function toInvictaPlan(row: PlanRow): InvictaPlan {
  const limits = row.limits ?? {};
  const num = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) ? value : null;
  const priceMonthly = Number(row.monthly_price);
  return {
    slug: row.slug,
    name: row.name,
    priceMonthly,
    priceCents: Math.round(priceMonthly * 100),
    creditsMonthly: num(limits.credits_monthly) ?? 0,
    weeklyRefillTo: num(limits.weekly_refill_to) ?? 0,
    workWeeklyRefillTo: num(limits.work_weekly_refill_to) ?? 0,
    parallelSessions: num(limits.parallel_sessions),
    codebaseRepos: num(limits.codebase_repos),
    replayRetentionDays: num(limits.replay_retention_days),
    liveApps: num(limits.live_apps),
    pooledCredits: limits.pooled_credits === true,
  };
}

export async function getInvictaPlans(
  db: SupabaseClient<any>,
): Promise<InvictaPlan[]> {
  const { data, error } = await db
    .from('subscription_plans')
    .select('slug, name, monthly_price, limits, active')
    .eq('active', true)
    .contains('limits', { app_slug: INVICTA_APP_SLUG })
    .order('sort_order', { ascending: true });
  if (error) throw new Error(`Invicta plan catalog could not be loaded: ${error.message}`);
  return ((data ?? []) as PlanRow[]).map(toInvictaPlan);
}

export async function getInvictaPlan(
  db: SupabaseClient<any>,
  slug: string,
): Promise<InvictaPlan | null> {
  const { data, error } = await db
    .from('subscription_plans')
    .select('slug, name, monthly_price, limits, active')
    .eq('slug', slug)
    .eq('active', true)
    .contains('limits', { app_slug: INVICTA_APP_SLUG })
    .maybeSingle();
  if (error) throw new Error(`Invicta plan could not be loaded: ${error.message}`);
  return data ? toInvictaPlan(data as PlanRow) : null;
}
