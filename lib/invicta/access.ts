import type { SupabaseClient } from '@supabase/supabase-js';
import {
  appSubscriptionUpgradeUrl,
  syncIndividualAppSubscription,
} from '@/lib/apps/sync-subscription';
import { INVICTA_APP_SLUG } from './plans';

export type InvictaAccess = {
  allowed: boolean;
  isAdmin: boolean;
  plan: string;
  status: string;
  reason?:
    | 'subscription_required'
    | 'trial_expired'
    | 'inactive'
    | 'billing_verification_unavailable';
  upgradeUrl?: string;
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
 */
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

  if (accessReason === 'trial_expired') {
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
