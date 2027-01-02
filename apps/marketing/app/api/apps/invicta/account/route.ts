import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { getInvictaAccess } from '@/lib/invicta/access';
import {
  INVICTA_LAUNCH_AT,
  INVICTA_TRIAL_HELD_STATUS,
  activateInvictaTrialIfDue,
} from '@/lib/invicta/trial-hold';
import { getInvictaCreditBalance, getInvictaWorkCreditBalance } from '@/lib/invicta/credits';
import { getInvictaTakeAway } from '@/lib/invicta/take-away';
import { INVICTA_APP_SLUG, getInvictaPlan, getInvictaPlans } from '@/lib/invicta/plans';
import { INVICTA_REPLENISH_PLANS, invictaReplenishCycle } from '@/lib/invicta/replenish';
import { INVICTA_GRADES, invictaGradeForPlan } from '@/lib/invicta/addendum';
import { syncIndividualAppSubscription } from '@/lib/apps/sync-subscription';
import { listConnectionSurface } from '@/lib/connections/service';
import { getInvictaWorkspace } from '@/lib/invicta/provisioning';
import { getInvictaPreferences } from '@/lib/invicta/preferences';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/apps/invicta/account
 *
 * The signed-in Invicta customer's account state in one read: canonical
 * access (lib/invicta/access), the synced subscription row, the credit
 * balance, the recent credit-ledger entries, and the per-user connected
 * accounts surface (GitHub / Supabase) from lib/connections. Everything
 * is scoped to the session user's id — nothing here accepts a user id
 * from the client.
 */
export async function GET() {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return NextResponse.json(
      {
        error: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Authentication verification is temporarily unavailable. Retry shortly.',
      },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = verifiedSession.user;
  if (!user?.id) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const db = await requireAdminClient();

  // A held pre-launch trial activates on launch day at the first read
  // (lib/invicta/trial-hold.ts) — run it before the parallel reads so
  // the subscription and credit balance below reflect the activation.
  await activateInvictaTrialIfDue(user.id, supabase).catch(() => null);

  const [access, subscription, creditBalance, workCreditBalance, takeAway, ledgerResult, connections, workspace, preferences] = await Promise.all([
    getInvictaAccess(user.id, supabase),
    syncIndividualAppSubscription(user.id, INVICTA_APP_SLUG, supabase),
    getInvictaCreditBalance(db, user.id).catch(() => null),
    getInvictaWorkCreditBalance(db, user.id).catch(() => null),
    getInvictaTakeAway(user.id, supabase).catch(() => null),
    db
      .from('user_app_credit_ledger')
      .select('id, operation, credits_delta, balance_after, source, metadata, created_at')
      .eq('user_id', user.id)
      .eq('app_slug', INVICTA_APP_SLUG)
      .order('created_at', { ascending: false })
      .limit(25),
    // Per-user connected accounts (lib/connections registry), read as
    // the customer surface: platformConfigured reflects the customer
    // OAuth pair (the apps registered with the customer callback), not
    // the Admin Dev Studio pair.
    listConnectionSurface(user.id, 'customer').catch(() => null),
    // The customer's isolated workspace (migration
    // 20261224230000_invicta_customer_workspaces.sql): pointers to the
    // customer's OWN GitHub repo and Supabase project. CRM data only —
    // no customer code or credentials are ever stored on the platform.
    getInvictaWorkspace(db, user.id).catch(() => null),
    // Personalization (migration 20261224250000): the customer's saved
    // model / intensity / environment defaults and favorites. The
    // studio initializes its picker from these; job creation resolves
    // the same values server-side. Best-effort — a preferences read
    // failure never breaks the account surface.
    getInvictaPreferences(db, user.id).catch(() => null),
  ]);

  // Site grade (Invicta User Agreement Addendum, lib/invicta/addendum.ts):
  // paid subscriptions only — trials have no grade and never upgrade, and
  // a missing subscription has nothing to grade, so both return null and
  // the studio UI falls back gracefully. Consumption is metered exactly
  // as lib/invicta/grade-upgrade.ts meters it (that module exports no
  // consumption helper): the negative user_app_credit_ledger deltas
  // whose created_at falls inside the subscription's current period.
  // Ceilings and grade names come from INVICTA_GRADES; the next tier's
  // price comes from the DB plan catalog (getInvictaPlans) — nothing is
  // hardcoded here.
  let grade: {
    gradeName: string;
    planSlug: string;
    ceiling: number;
    consumedThisPeriod: number;
    nextGradeName: string | null;
    nextPlanPriceCents: number | null;
  } | null = null;
  const gradeDef =
    subscription && subscription.status === 'active'
      ? invictaGradeForPlan(String(subscription.plan || ''))
      : null;
  if (gradeDef) {
    try {
      const periodStart = subscription.current_period_start
        ? String(subscription.current_period_start)
        : null;
      const periodEnd = subscription.current_period_end
        ? String(subscription.current_period_end)
        : null;
      let consumedThisPeriod = 0;
      if (periodStart) {
        let consumptionQuery = db
          .from('user_app_credit_ledger')
          .select('credits_delta')
          .eq('user_id', user.id)
          .eq('app_slug', INVICTA_APP_SLUG)
          .gte('created_at', periodStart);
        if (periodEnd) consumptionQuery = consumptionQuery.lt('created_at', periodEnd);
        const { data: consumptionRows, error: consumptionError } = await consumptionQuery;
        if (consumptionError) throw new Error(consumptionError.message);
        consumedThisPeriod = (consumptionRows ?? []).reduce((total: number, row: { credits_delta: number | string | null }) => {
          const delta = Number(row.credits_delta ?? 0);
          return delta < 0 ? total - delta : total;
        }, 0);
      }
      let nextGradeName: string | null = null;
      let nextPlanPriceCents: number | null = null;
      if (gradeDef.nextPlanSlug) {
        nextGradeName = INVICTA_GRADES[gradeDef.nextPlanSlug]?.grade ?? null;
        const plans = await getInvictaPlans(db).catch(() => []);
        const nextPlan = plans.find((plan) => plan.slug === gradeDef.nextPlanSlug);
        nextPlanPriceCents = nextPlan ? nextPlan.priceCents : null;
      }
      grade = {
        gradeName: gradeDef.grade,
        planSlug: gradeDef.planSlug,
        ceiling: gradeDef.creditCeiling,
        consumedThisPeriod,
        nextGradeName,
        nextPlanPriceCents,
      };
    } catch {
      grade = null;
    }
  }

  // Weekly replenish state (owner rulings, Dec 28, 2026;
  // lib/invicta/replenish.ts): Pro and Business only. The figures and
  // the next replenish date are part of the account surface at all
  // times, and the customer's credit alerts ride along — an alert is
  // the receipt that lands in-product when a replenish adds credits.
  // Best-effort like the other reads here: before the alerts table's
  // migration applies, the read simply comes back empty.
  let replenish: {
    eligible: boolean;
    regularRefillTo: number;
    workRefillTo: number;
    nextReplenishAt: string | null;
  } | null = null;
  if (
    subscription &&
    subscription.status === 'active' &&
    INVICTA_REPLENISH_PLANS.includes(String(subscription.plan || ''))
  ) {
    try {
      const plan = await getInvictaPlan(db, String(subscription.plan));
      const cycle = invictaReplenishCycle(subscription.current_period_start ?? null, new Date());
      if (plan && cycle) {
        replenish = {
          eligible: true,
          regularRefillTo: plan.weeklyRefillTo,
          workRefillTo: plan.workWeeklyRefillTo,
          nextReplenishAt: cycle.nextReplenishAt.toISOString(),
        };
      }
    } catch {
      replenish = null;
    }
  }
  let creditAlerts: Array<Record<string, unknown>> = [];
  try {
    const { data: alertRows } = await db
      .from('invicta_credit_alerts')
      .select('id, kind, message, regular_added, work_added, regular_balance_after, work_balance_after, next_replenish_at, created_at')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(5);
    creditAlerts = (alertRows ?? []).map((row: any) => ({
      id: row.id,
      kind: row.kind,
      message: row.message,
      regularAdded: row.regular_added,
      workAdded: row.work_added,
      regularBalanceAfter: row.regular_balance_after,
      workBalanceAfter: row.work_balance_after,
      nextReplenishAt: row.next_replenish_at,
      createdAt: row.created_at,
    }));
  } catch {
    creditAlerts = [];
  }

  return NextResponse.json({
    access,
    grade,
    replenish,
    creditAlerts,
    subscription: subscription
      ? {
          status: subscription.status ?? null,
          plan: subscription.plan ?? null,
          trialStartsAt:
            subscription.status === INVICTA_TRIAL_HELD_STATUS
              ? INVICTA_LAUNCH_AT.toISOString()
              : null,
          trialEndsAt: subscription.trial_ends_at ?? null,
          currentPeriodStart: subscription.current_period_start ?? null,
          currentPeriodEnd: subscription.current_period_end ?? null,
          accessReason: subscription.access_reason ?? null,
          upgradeUrl: subscription.upgrade_url ?? null,
        }
      : null,
    creditBalance,
    workCreditBalance,
    takeAway: takeAway
      ? {
          allowed: takeAway.allowed,
          plan: takeAway.plan,
          status: takeAway.status,
          reason: takeAway.reason ?? null,
          upgradeUrl: takeAway.upgradeUrl ?? null,
        }
      : null,
    creditLedger: ledgerResult.data ?? [],
    connections: connections
      ? connections.map((provider) => ({
          provider: provider.provider,
          displayName: provider.displayName,
          blurb: provider.blurb,
          platformConfigured: provider.platformConfigured,
          connection: provider.connection
            ? {
                status: provider.connection.status,
                accountLogin: provider.connection.externalAccountLogin,
                accountName: provider.connection.externalAccountName,
                scopes: provider.connection.scopes,
                connectedAt: provider.connection.connectedAt,
                lastUsedAt: provider.connection.lastUsedAt,
              }
            : null,
        }))
      : [],
    workspace: workspace
      ? {
          status: workspace.status,
          ready: workspace.status === 'ready',
          githubConnected: workspace.github_connected,
          githubRepoFullName: workspace.github_repo_full_name,
          githubRepoUrl: workspace.github_repo_url,
          supabaseConnected: workspace.supabase_connected,
          supabaseProjectRef: workspace.supabase_project_ref,
          supabaseProjectName: workspace.supabase_project_name,
          lastError: workspace.last_error,
          updatedAt: workspace.updated_at,
        }
      : null,
    billingUrl: '/store/account/billing',
    planUrl: `/store/apps/${INVICTA_APP_SLUG}`,
    preferences,
  });
}
