import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { getInvictaPlans, INVICTA_APP_SLUG } from '@/lib/invicta/plans';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/invicta
 *
 * Invicta CRM read model for the admin studio. Invicta is the public
 * autonomous coding studio product; its commerce records live in the
 * shared subscription/credit foundation:
 *
 * - Subscriptions: public.user_app_subscriptions (app_slug = 'invicta'),
 *   joined to public.profiles for customer name/email.
 * - Credit wallets: public.user_app_credit_wallets (app_slug = 'invicta').
 * - Credit activity: public.user_app_credit_ledger (app_slug = 'invicta').
 * - Studio jobs: public.studio_runs, scoped to users who hold an Invicta
 *   subscription or credit wallet (the Invicta customer set), so platform
 *   staff runs are not presented as customer jobs.
 * - Catalog plans: public.subscription_plans via getInvictaPlans(), the
 *   one canonical Invicta price source (no prices are carried in code).
 *
 * Read-only: no mutation endpoints exist for these records and none are
 * invented here.
 */

const CUSTOMER_LIMIT = 500;
const ACTIVITY_LIMIT = 50;
const RUN_LIMIT = 50;

type ProfileRow = { id: string; full_name: string | null; email: string | null };

export async function GET(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  try {
    const db = await requireAdminClient();

    const [plans, subscriptionsResult, walletsResult, ledgerResult] = await Promise.all([
      getInvictaPlans(db),
      db
        .from('user_app_subscriptions')
        .select(
          'id, user_id, plan, status, trial_ends_at, current_period_start, current_period_end, billing_provider, created_at, updated_at',
        )
        .eq('app_slug', INVICTA_APP_SLUG)
        .order('updated_at', { ascending: false })
        .limit(CUSTOMER_LIMIT),
      db
        .from('user_app_credit_wallets')
        .select('user_id, balance, lifetime_granted, lifetime_used, updated_at')
        .eq('app_slug', INVICTA_APP_SLUG),
      db
        .from('user_app_credit_ledger')
        .select('id, user_id, operation, credits_delta, balance_after, source, created_at')
        .eq('app_slug', INVICTA_APP_SLUG)
        .order('created_at', { ascending: false })
        .limit(ACTIVITY_LIMIT),
    ]);

    if (subscriptionsResult.error) throw subscriptionsResult.error;
    if (walletsResult.error) throw walletsResult.error;
    if (ledgerResult.error) throw ledgerResult.error;

    const subscriptions = subscriptionsResult.data ?? [];
    const wallets = walletsResult.data ?? [];
    const ledger = ledgerResult.data ?? [];

    // The Invicta customer set: anyone holding an Invicta subscription or
    // an Invicta credit wallet (trial wallets exist before a subscription).
    const customerIds = new Set<string>();
    for (const row of subscriptions) if (row.user_id) customerIds.add(String(row.user_id));
    for (const row of wallets) if (row.user_id) customerIds.add(String(row.user_id));
    for (const row of ledger) if (row.user_id) customerIds.add(String(row.user_id));

    const profilesById = new Map<string, ProfileRow>();
    if (customerIds.size) {
      const { data: profiles, error: profilesError } = await db
        .from('profiles')
        .select('id, full_name, email')
        .in('id', Array.from(customerIds));
      if (profilesError) throw profilesError;
      for (const profile of (profiles ?? []) as ProfileRow[]) {
        profilesById.set(String(profile.id), profile);
      }
    }

    const identity = (userId: string | null) => {
      const profile = userId ? profilesById.get(String(userId)) : undefined;
      return {
        user_id: userId,
        name: profile?.full_name ?? null,
        email: profile?.email ?? null,
      };
    };

    const walletByUser = new Map<string, (typeof wallets)[number]>();
    for (const wallet of wallets) {
      if (wallet.user_id) walletByUser.set(String(wallet.user_id), wallet);
    }

    const customers = subscriptions.map((subscription) => {
      const wallet = subscription.user_id ? walletByUser.get(String(subscription.user_id)) : undefined;
      return {
        subscription_id: subscription.id,
        ...identity(subscription.user_id ?? null),
        plan: subscription.plan,
        status: subscription.status,
        trial_ends_at: subscription.trial_ends_at,
        current_period_start: subscription.current_period_start,
        current_period_end: subscription.current_period_end,
        billing_provider: subscription.billing_provider,
        credit_balance: wallet?.balance ?? 0,
        credits_lifetime_granted: wallet?.lifetime_granted ?? 0,
        credits_lifetime_used: wallet?.lifetime_used ?? 0,
        created_at: subscription.created_at,
        updated_at: subscription.updated_at,
      };
    });

    // Recent studio jobs for the Invicta customer set only.
    let recentRuns: Array<Record<string, unknown>> = [];
    if (customerIds.size) {
      const { data: runs, error: runsError } = await db
        .from('studio_runs')
        .select('id, user_id, goal, status, started_at, completed_at, created_at, updated_at')
        .in('user_id', Array.from(customerIds))
        .order('created_at', { ascending: false })
        .limit(RUN_LIMIT);
      if (runsError) throw runsError;
      recentRuns = (runs ?? []).map((run) => ({
        id: run.id,
        ...identity(run.user_id ?? null),
        goal: run.goal,
        status: run.status,
        started_at: run.started_at,
        completed_at: run.completed_at,
        created_at: run.created_at,
        updated_at: run.updated_at,
      }));
    }

    const now = Date.now();
    const summary = {
      total_customers: customers.length,
      active: customers.filter((c) => c.status === 'active').length,
      trialing: customers.filter(
        (c) =>
          c.status === 'trial' ||
          (c.trial_ends_at != null && new Date(c.trial_ends_at as string).getTime() > now),
      ).length,
      past_due: customers.filter((c) => c.status === 'past_due').length,
      canceled: customers.filter((c) => c.status === 'canceled' || c.status === 'cancelled').length,
      credits_outstanding: wallets.reduce((sum, w) => sum + (Number(w.balance) || 0), 0),
      credits_lifetime_granted: wallets.reduce((sum, w) => sum + (Number(w.lifetime_granted) || 0), 0),
      credits_lifetime_used: wallets.reduce((sum, w) => sum + (Number(w.lifetime_used) || 0), 0),
    };

    return NextResponse.json({
      plans,
      summary,
      customers,
      recent_credit_activity: ledger.map((entry) => ({
        id: entry.id,
        ...identity(entry.user_id ?? null),
        operation: entry.operation,
        credits_delta: entry.credits_delta,
        balance_after: entry.balance_after,
        source: entry.source,
        created_at: entry.created_at,
      })),
      recent_runs: recentRuns,
    });
  } catch (error) {
    logger.error('[admin/invicta] CRM read failed', error);
    return NextResponse.json({ error: 'Invicta CRM data could not be loaded.' }, { status: 500 });
  }
}
