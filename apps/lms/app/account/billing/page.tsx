'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import {
  CreditCard,
  Calendar,
  ExternalLink,
  Check,
  AlertTriangle,
  Clock,
  Loader2,
} from 'lucide-react';
import { PLANS, LicenseStatus, PlanId } from '@/lib/license/types';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { logger } from '@/lib/logger';
import { getErrorContext, normalizeError } from '@/lib/errors/normalize-error';

interface LicenseData {
  status: LicenseStatus;
  // The plan exactly as recorded on the profile. It is NOT defaulted:
  // a profile with no subscription_plan has no plan to display, and a
  // recorded plan that is not in the PLANS catalog renders as its
  // recorded name only — never with another plan's price or features.
  planId: PlanId | null;
  recordedPlan: string | null;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date | null;
  providerCustomerId: string | null;
}

export default function BillingPage() {
  const [isLoading, setIsLoading] = useState(false);
  const [isPageLoading, setIsPageLoading] = useState(true);
  const [license, setLicense] = useState<LicenseData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function fetchLicenseData() {
      const supabase = createClient();

      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        setError('Please sign in to view billing information');
        setIsPageLoading(false);
        return;
      }

      // Fetch license/subscription data from profiles or a licenses table
      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select(
          'provider_customer_id, billing_customer_id, subscription_status, subscription_plan, trial_ends_at, current_period_end',
        )
        .eq('id', user.id)
        .maybeSingle();

      if (profileError && profileError.code !== 'PGRST116') {
        logger.error('Error fetching profile', normalizeError(profileError, 'Failed to fetch profile'), getErrorContext(profileError));
      }

      if (profile?.subscription_status) {
        // A subscription exists only when the profile records one.
        // Every signed-in user has a profiles row, so the row's mere
        // existence proves nothing: defaulting a missing status to
        // 'trial' and a missing plan to 'core' fabricated a Trial /
        // Core Plan ($750/mo) for users who never subscribed.
        setLicense({
          status: profile.subscription_status as LicenseStatus,
          planId: (profile.subscription_plan as PlanId) ?? null,
          recordedPlan: profile.subscription_plan ?? null,
          trialEndsAt: profile.trial_ends_at ? new Date(profile.trial_ends_at) : null,
          currentPeriodEnd: profile.current_period_end
            ? new Date(profile.current_period_end)
            : null,
          // Canonical provider identity only (QuickBooks / PayPal).
          // The retired provider's legacy identifier column must never
          // feed a live billing surface.
          providerCustomerId: profile.provider_customer_id ?? profile.billing_customer_id ?? null,
        });
      } else {
        // No subscription data yet - show default state
        setLicense(null);
      }

      setIsPageLoading(false);
    }

    fetchLicenseData();
  }, []);

  const handleManageBilling = async () => {
    setIsLoading(true);
    try {
      const response = await fetch('/api/billing/portal', { method:'POST' });
      const data = await response.json();
      if (response.ok && data.url === '/account/payment-methods') {
        window.location.href = data.url;
      } else {
        alert('Failed to open billing portal');
      }
    } catch (error) {
      logger.error('Portal error', normalizeError(error, 'Portal error'), getErrorContext(error));
      alert('Failed to open billing portal');
    } finally {
      setIsLoading(false);
    }
  };

  const getStatusDisplay = (licenseData: LicenseData) => {
    switch (licenseData.status) {
      case 'trial':
        const daysLeft = licenseData.trialEndsAt
          ? Math.ceil((licenseData.trialEndsAt.getTime() - Date.now()) / (1000 * 60 * 60 * 24))
          : 0;
        return {
          label: 'Trial',
          color: 'blue',
          icon: Clock,
          message: daysLeft > 0 ? `${daysLeft} days remaining` : 'Trial expired',
        };
      case 'active':
        return {
          label: 'Active',
          color: 'green',
          icon: Check,
          message: 'Your subscription is active',
        };
      case 'past_due':
        return {
          label: 'Past Due',
          color: 'amber',
          icon: AlertTriangle,
          message: 'Payment failed - please update your card',
        };
      case 'suspended':
        return {
          label: 'Suspended',
          color: 'red',
          icon: AlertTriangle,
          message: 'Access suspended - payment required',
        };
      case 'canceled':
        return {
          label: 'Canceled',
          color: 'gray',
          icon: AlertTriangle,
          message: licenseData.currentPeriodEnd
            ? `Access until ${licenseData.currentPeriodEnd.toLocaleDateString()}`
            : 'Subscription canceled',
        };
      default:
        // A recorded status outside the catalog enum (e.g.
        // 'paid_in_full') is real data: show it as recorded instead
        // of relabeling it "Unknown".
        return {
          label: String(licenseData.status).replace(/_/g, ' '),
          color: 'gray',
          icon: Check,
          message: 'Status as recorded on your account',
        };
    }
  };

  if (isPageLoading) {
    return (
      <div className="min-h-screen bg-white py-12 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-slate-700" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-white py-12">
        <div className="max-w-3xl mx-auto px-4">
          <div className="bg-white rounded-xl shadow-sm p-8 text-center">
            <AlertTriangle className="w-12 h-12 text-amber-500 mx-auto mb-4" />
            <h1 className="text-xl font-bold text-slate-900 mb-2">{error}</h1>
            <Link href="/login" className="text-brand-blue-600 hover:underline">
              Sign in to continue
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!license) {
    return (
      <div className="min-h-screen bg-white py-12">
        <div className="max-w-3xl mx-auto px-4">
          <div className="mb-8">
            <h1 className="text-3xl font-black text-slate-900">Billing</h1>
            <p className="text-slate-700">Manage your subscription and payment methods</p>
          </div>

          <div className="bg-white rounded-xl shadow-sm p-8 text-center">
            <CreditCard className="w-12 h-12 text-slate-700 mx-auto mb-4" />
            <h2 className="text-xl font-bold text-slate-900 mb-2">No Active Subscription</h2>
            <p className="text-slate-700 mb-6">
              You don't have an active subscription yet. Explore our plans to get started.
            </p>
            <Link
              href="https://www.elevateforhumanity.org/license/pricing"
              className="inline-flex items-center gap-2 bg-brand-orange-500 text-white px-6 py-3 rounded-lg font-bold hover:bg-brand-orange-600"
            >
              View Plans
            </Link>
          </div>

          <div className="mt-8 text-center">
            <Link href="/account" className="text-slate-700 hover:text-slate-900">
              ← Back to Account
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // Only a recorded plan that exists in the catalog gets the catalog's
  // price and feature list. Any other recorded plan renders by name
  // alone; PLANS[planId] must never be dereferenced unchecked (a
  // recorded plan outside the catalog made it undefined and crashed
  // this page for the account that actually had a subscription).
  const plan = license.planId ? PLANS[license.planId] : undefined;
  const recordedPlanName = license.recordedPlan
    ? license.recordedPlan.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
    : null;
  const status = getStatusDisplay(license);
  const StatusIcon = status.icon;

  return (
    <div className="min-h-screen bg-white">
      {/* Breadcrumbs */}
      <div className="bg-white border-b">
        <div className="max-w-6xl mx-auto px-4 py-3">
          <Breadcrumbs items={[{ label: 'Account', href: '/account' }, { label: 'Billing' }]} />
        </div>
      </div>

      <div className="max-w-3xl mx-auto px-4 py-12">
        <div className="mb-8">
          <h1 className="text-3xl font-black text-slate-900">Billing</h1>
          <p className="text-slate-700">Manage your subscription and payment methods</p>
        </div>

        {/* Status Card */}
        <div className="bg-white rounded-xl shadow-sm p-6 mb-6">
          <div className="flex items-start justify-between">
            <div>
              <h2 className="text-lg font-bold text-slate-900 mb-1">Subscription Status</h2>
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1 px-2 py-1 bg-${status.color}-100 text-${status.color}-700 text-sm font-medium rounded-full`}
                >
                  <StatusIcon className="w-4 h-4" />
                  {status.label}
                </span>
                <span className="text-slate-700 text-sm">{status.message}</span>
              </div>
            </div>
          </div>

          {license.status === 'trial' && license.trialEndsAt && (
            <div className="mt-4 p-4 bg-brand-blue-50 rounded-lg">
              <div className="flex items-center gap-3">
                <Calendar className="w-5 h-5 text-brand-blue-600" />
                <div>
                  <p className="font-medium text-brand-blue-900">
                    Trial ends{' '}
                    {license.trialEndsAt.toLocaleDateString('en-US', {
                      timeZone: 'UTC',
                      weekday: 'long',
                      month: 'long',
                      day: 'numeric',
                    })}
                  </p>
                  <p className="text-sm text-brand-blue-700">
                    Billing runs through QuickBooks invoices and PayPal — nothing is charged
                    automatically when a trial ends.
                  </p>
                </div>
              </div>
            </div>
          )}

          {license.status === 'past_due' && (
            <div className="mt-4 p-4 bg-amber-50 rounded-lg">
              <p className="text-amber-900">
                Your last payment failed. Please update your payment method to avoid service
                interruption.
              </p>
            </div>
          )}
        </div>

        {/* Plan Card */}
        <div className="bg-white rounded-xl shadow-sm p-6 mb-6">
          <h2 className="text-lg font-bold text-slate-900 mb-4">Current Plan</h2>
          <div className="flex items-center justify-between p-4 bg-white rounded-lg">
            <div>
              <p className="font-bold text-slate-900">
                {plan ? `${plan.name} Plan` : recordedPlanName ? `${recordedPlanName}` : 'No plan recorded'}
              </p>
              {plan && (
                <p className="text-slate-700">
                  ${plan.price}/{plan.interval}
                </p>
              )}
            </div>
            <button
              onClick={handleManageBilling}
              disabled={isLoading}
              className="text-brand-blue-600 font-medium hover:underline disabled:opacity-50"
            >
              Change Plan
            </button>
          </div>

          {plan && (
            <div className="mt-4">
              <h3 className="text-sm font-medium text-slate-900 mb-2">Included:</h3>
              <ul className="space-y-1">
                {plan.features.map((feature, idx) => (
                  <li key={idx} className="flex items-center gap-2 text-sm text-slate-700">
                    <Check className="w-4 h-4 text-brand-green-600" />
                    {feature}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Payment Method Card */}
        {license.providerCustomerId && (
          <div className="bg-white rounded-xl shadow-sm p-6 mb-6">
            <h2 className="text-lg font-bold text-slate-900 mb-4">Payment Method</h2>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-white rounded-lg flex items-center justify-center">
                  <CreditCard className="w-5 h-5 text-slate-700" />
                </div>
                <div>
                  <p className="font-medium text-slate-900">Payment method on file</p>
                  <p className="text-sm text-slate-700">Historical billing profile</p>
                </div>
              </div>
              <button
                onClick={handleManageBilling}
                disabled={isLoading}
                className="text-brand-blue-600 font-medium hover:underline disabled:opacity-50"
              >
                Update
              </button>
            </div>
          </div>
        )}

        {/* Manage Billing Button */}
        <div className="bg-white rounded-xl shadow-sm p-6">
          <h2 className="text-lg font-bold text-slate-900 mb-2">Billing Portal</h2>
          <p className="text-slate-700 mb-4">
            Manage your payment methods.
          </p>
          <button
            onClick={handleManageBilling}
            disabled={isLoading}
            className="inline-flex items-center gap-2 bg-slate-900 text-white px-6 py-3 rounded-lg font-bold hover:bg-slate-800 transition-colors disabled:opacity-50"
          >
            {isLoading ? (
              'Loading...'
            ) : (
              <>
                Manage Billing
                <ExternalLink className="w-4 h-4" />
              </>
            )}
          </button>
          <p className="text-xs text-slate-700 mt-3">Opens account payment methods</p>
        </div>

        {/* Back Link */}
        <div className="mt-8 text-center">
          <Link href="/account" className="text-slate-700 hover:text-slate-900">
            ← Back to Account
          </Link>
        </div>
      </div>
    </div>
  );
}
