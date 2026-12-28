import type { SupabaseClient } from '@supabase/supabase-js';
import {
  appSubscriptionUpgradeUrl,
  syncIndividualAppSubscription,
} from '@/lib/apps/sync-subscription';
import { INVICTA_APP_SLUG } from './plans';
import { getInvictaCreditBalance } from './credits';
import {
  INVICTA_LAUNCH_AT,
  INVICTA_TRIAL_HELD_STATUS,
  activateInvictaTrialIfDue,
} from './trial-hold';

export type InvictaAccess = {
  allowed: boolean;
  isAdmin: boolean;
  plan: string;
  status: string;
  reason?:
    | 'subscription_required'
    | 'trial_expired'
    | 'trial_scheduled'
    | 'inactive'
    | 'billing_verification_unavailable';
  upgradeUrl?: string;
  /** Set when reason is 'trial_scheduled': the held trial's launch-day start. */
  trialStartsAt?: string;
};

/**
 * Canonical Invicta entitlement check, mirroring the proven Website
 * Builder gate (lib/apps/website-builder-access.ts): platform admins
 * operate without a personal subscription; everyone else needs a
 * user_app_subscriptions row for the Invicta app that is in an active
 * paid period or an unexpired trial. The shared sync helper transitions
 * an expired trial to inactive with reason 'trial_expired' — that
 * transition IS the free-trial shutoff: once the trial window passes
 * without a paid subscription, this gate stops allowing work.
 * A pre-launch sign-up's row sits in 'trial_held' until launch day
 * (lib/invicta/trial-hold.ts): this gate activates it when due and
 * otherwise reports it as 'trial_scheduled', never as usable access.
 */
/**
 * Purchased-credit standing for a trial-expired account (owner ruling,
 * Dec 28, 2026): at trial end the account shuts down and the wall
 * offers exactly two ways forward — upgrade to a full subscription, or
 * ADD CREDITS to keep going. A credit-pack purchase lands on the ledger
 * as a 'credit_pack_purchase' row (lib/invicta/fulfillment.ts); a
 * customer holding such a purchase and a positive balance keeps
 * working on those credits. Fails closed: any read error reads as no
 * standing, so the shutdown stands.
 */
async function purchasedCreditStanding(
  supabase: SupabaseClient<any>,
  userId: string,
): Promise<{ hasPurchased: boolean; balance: number }> {
  try {
    const { data } = await supabase
      .from('user_app_credit_ledger')
      .select('id')
      .eq('user_id', userId)
      .eq('app_slug', INVICTA_APP_SLUG)
      .eq('operation', 'credit_pack_purchase')
      .limit(1)
      .maybeSingle();
    if (!data?.id) return { hasPurchased: false, balance: 0 };
    const balance = await getInvictaCreditBalance(supabase, userId);
    return { hasPurchased: true, balance };
  } catch {
    return { hasPurchased: false, balance: 0 };
  }
}

export async function getInvictaAccess(
  userId: string,
  supabase: SupabaseClient<any>,
): Promise<InvictaAccess> {
  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', userId)
    .maybeSingle();

  const isAdmin = profile?.role === 'admin' || profile?.role === 'super_admin';
  if (isAdmin) {
    return { allowed: true, isAdmin: true, plan: 'enterprise', status: 'active' };
  }

  // Pre-launch trial hold (Dec 26, 2026 ruling): a held trial activates
  // on launch day at the first access read — full 14 days, grant and
  // provisioning run inside the activation. Before launch this is a
  // no-op beyond confirming the hold is still pending.
  await activateInvictaTrialIfDue(userId, supabase).catch(() => null);

  const subscription = await syncIndividualAppSubscription(
    userId,
    INVICTA_APP_SLUG,
    supabase,
  );

  if (!subscription) {
    return {
      allowed: false,
      isAdmin: false,
      plan: 'starter',
      status: 'missing',
      reason: 'subscription_required',
      upgradeUrl: appSubscriptionUpgradeUrl(INVICTA_APP_SLUG, 'subscription-required'),
    };
  }

  const status = String(subscription.status || 'inactive');
  const plan = String(subscription.plan || 'starter');
  const accessReason = String(subscription.access_reason || '');

  if (status === INVICTA_TRIAL_HELD_STATUS) {
    return {
      allowed: false,
      isAdmin: false,
      plan,
      status: 'trial_scheduled',
      reason: 'trial_scheduled',
      trialStartsAt: INVICTA_LAUNCH_AT.toISOString(),
    };
  }

  if (accessReason === 'trial_expired') {
    // The add-credits way forward (owner ruling, Dec 28, 2026):
    // purchased credits reopen the account as pay-as-you-go 'credits'
    // access. Jobs meter from the same wallet, and the moment the
    // balance reaches zero this branch denies again — the shutdown is
    // automatic in both directions, never a nag or a grace period.
    const standing = await purchasedCreditStanding(supabase, userId);
    if (standing.hasPurchased && standing.balance > 0) {
      return { allowed: true, isAdmin: false, plan, status: 'credits' };
    }
    return {
      allowed: false,
      isAdmin: false,
      plan,
      status: 'expired',
      reason: 'trial_expired',
      upgradeUrl:
        subscription.upgrade_url ||
        appSubscriptionUpgradeUrl(INVICTA_APP_SLUG, 'trial-expired'),
    };
  }

  if (status === 'billing_verification_unavailable') {
    return {
      allowed: false,
      isAdmin: false,
      plan,
      status,
      reason: 'billing_verification_unavailable',
      upgradeUrl:
        subscription.upgrade_url ||
        appSubscriptionUpgradeUrl(INVICTA_APP_SLUG, 'billing-verification-unavailable'),
    };
  }

  if (status !== 'trial' && status !== 'active') {
    return {
      allowed: false,
      isAdmin: false,
      plan,
      status,
      reason: 'inactive',
      upgradeUrl:
        subscription.upgrade_url || appSubscriptionUpgradeUrl(INVICTA_APP_SLUG, status),
    };
  }

  return { allowed: true, isAdmin: false, plan, status };
}
