import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { appSubscriptionUpgradeUrl } from '@/lib/apps/sync-subscription';
import { getInvictaAccess, type InvictaAccess } from './access';
import { INVICTA_APP_SLUG } from './plans';

/**
 * Take-away entitlement (owner rulings, Dec 28, 2026): work built in
 * Invicta can leave Invicta — connect a workspace out to the customer's
 * own GitHub/Supabase, with completed work staged on the customer's own
 * branch in their own repository — ONLY on an active
 * Pro or Business subscription. "They start on our stuff, they finish
 * on our stuff": trial accounts and Personal (the regular tier) hold
 * no take-away at all, and pay-as-you-go credit standing is not a
 * subscription, so it holds none either. Platform admins operate the
 * platform itself and are not customer-gated.
 *
 * This module is the one place the rule is read. Every take-away route
 * gates on it; the in-product upgrade prompt keys off it.
 */
export const INVICTA_TAKEAWAY_PLANS: readonly string[] = [
  'invicta-pro',
  'invicta-business',
];

export type InvictaTakeAway = {
  allowed: boolean;
  isAdmin: boolean;
  plan: string;
  status: string;
  /** Why take-away is closed, when it is: the account's access reason, or 'plan_required' for a working account on the wrong tier. */
  reason?: string;
  upgradeUrl?: string;
};

export function invictaTakeAwayForAccess(access: InvictaAccess): InvictaTakeAway {
  if (access.isAdmin) {
    return { allowed: true, isAdmin: true, plan: access.plan, status: access.status };
  }
  if (!access.allowed) {
    return {
      allowed: false,
      isAdmin: false,
      plan: access.plan,
      status: access.status,
      reason: access.reason ?? 'subscription_required',
      upgradeUrl:
        access.upgradeUrl ??
        appSubscriptionUpgradeUrl(INVICTA_APP_SLUG, 'takeaway-requires-pro-or-business'),
    };
  }
  if (access.status === 'active' && INVICTA_TAKEAWAY_PLANS.includes(access.plan)) {
    return { allowed: true, isAdmin: false, plan: access.plan, status: access.status };
  }
  return {
    allowed: false,
    isAdmin: false,
    plan: access.plan,
    status: access.status,
    // A trial account is told it is the trial; a working account on
    // the wrong tier (Personal, or pay-as-you-go credit standing) is
    // told a qualifying plan is required. Both get the upgrade path.
    reason: access.status === 'trial' ? 'trial' : 'plan_required',
    upgradeUrl: appSubscriptionUpgradeUrl(INVICTA_APP_SLUG, 'takeaway-requires-pro-or-business'),
  };
}

export async function getInvictaTakeAway(
  userId: string,
  db: SupabaseClient<any>,
): Promise<InvictaTakeAway> {
  return invictaTakeAwayForAccess(await getInvictaAccess(userId, db));
}

/** The gate's answer when a take-away attempt is refused: a call to action, never a dead end. */
export const INVICTA_TAKEAWAY_UPGRADE_CTA = {
  error: 'TAKEAWAY_REQUIRES_PRO_OR_BUSINESS',
  message:
    'Taking your work out of Invicta — connecting your own GitHub and Supabase, with your completed work staged on your own branch in your own repository — comes with Pro and Business. Upgrade to take your work with you; everything you have built stays right here, ready to go with you.',
} as const;

/**
 * The proactive upgrade prompt (owner ruling, Dec 28, 2026): once a
 * customer who cannot take work out has a completed deliverable — the
 * strongest existing signal that the build matters — the product
 * prompts them to upgrade to Pro or Business to take it with them.
 * The prompt never gates work: it is a presentation decision only,
 * and this predicate is all it is allowed to decide.
 */
export function shouldPromptTakeAwayUpgrade(input: {
  accessAllowed: boolean;
  takeAwayAllowed: boolean;
  completedDeliverables: number;
}): boolean {
  return (
    input.accessAllowed &&
    !input.takeAwayAllowed &&
    input.completedDeliverables >= 1
  );
}
