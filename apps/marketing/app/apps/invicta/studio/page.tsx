import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { getInvictaAccess } from '@/lib/invicta/access';
import { syncIndividualAppSubscription } from '@/lib/apps/sync-subscription';
import { INVICTA_APP_SLUG } from '@/lib/invicta/plans';
import { warmCustomerPoolOnArrival } from '@/lib/invicta/customer-pool-warmup';
import { InvictaHubApp } from '@/apps/marketing/components/invicta/InvictaHubApp';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Invicta Studio | Elevate Apps',
  description: 'Direct autonomous coding jobs with Invicta and inspect every run.',
  manifest: '/manifest-invicta.json',
  themeColor: '#ffffff',
  icons: {
    icon: [
      { url: '/icons/invicta/favicon-48.png', sizes: '48x48', type: 'image/png' },
      { url: '/icons/invicta/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/icons/invicta/favicon.ico', sizes: '16x16 32x32 48x48' },
    ],
    apple: [{ url: '/icons/invicta/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  robots: { index: false, follow: false },
};

/**
 * The standalone Invicta customer app (PWA start_url target). Distinct
 * from the internal admin Dev Studio: this surface only ever shows the
 * signed-in customer their own plan, credits, jobs, run ledgers, and
 * connected accounts, through the customer API routes under
 * /api/apps/invicta.
 *
 * Signed out → login with a return path. Signed in without access → the
 * gated screen inside InvictaStudioApp (plan / trial CTAs), never a
 * blank shell.
 */
export default async function InvictaStudioPage({
  searchParams,
}: {
  searchParams: Promise<{
    trial_job?: string | string[];
    demo_claim?: string | string[];
    source?: string | string[];
  }>;
}) {
  // Warm-on-arrival (owner ruling, Dec 29, 2026 — "Warm-on-arrival
  // only — $0 added"): a customer reaching the studio starts their
  // CPU pool warming in the background. It fires before the auth
  // redirect on purpose, so even a sign-in-bound arrival pays the
  // pool's cold load while they sign in and compose, not on their
  // first call. Fire-and-forget: it cannot delay or fail this page.
  warmCustomerPoolOnArrival();
  const params = await searchParams;
  const carried = params?.trial_job;
  const trialJob = (typeof carried === 'string' ? carried : '').slice(0, 600);
  // The demo's claim token rides alongside the goal: when the
  // visitor lands here with access, the Hub moves the demo job
  // they already watched being built into their own account, so
  // conversion continues the same work instead of restarting it.
  const carriedClaim = params?.demo_claim;
  const demoClaim = (typeof carriedClaim === 'string' ? carriedClaim : '').slice(0, 200);
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  if (!user) {
    const backParts: string[] = [];
    if (trialJob) backParts.push(`trial_job=${encodeURIComponent(trialJob)}`);
    if (demoClaim) backParts.push(`demo_claim=${encodeURIComponent(demoClaim)}`);
    if (backParts.length > 0) backParts.push('source=sim');
    const back = backParts.length > 0
      ? `/apps/invicta/studio?${backParts.join('&')}`
      : '/apps/invicta/studio';
    redirect(`/apps/invicta/signup?mode=signin&redirect=${encodeURIComponent(back)}`);
  }

  const access = await getInvictaAccess(user.id, supabase);
  const subscription = access.isAdmin
    ? null
    : await syncIndividualAppSubscription(user.id, INVICTA_APP_SLUG, supabase);

  return (
    <InvictaHubApp
      initialGoal={trialJob || undefined}
      demoClaim={demoClaim || undefined}
      userEmail={user.email ?? ''}
      access={{
        allowed: access.allowed,
        isAdmin: access.isAdmin,
        plan: access.plan,
        status: access.status,
        reason: access.reason ?? null,
        upgradeUrl: access.upgradeUrl ?? null,
      }}
      subscription={
        subscription
          ? {
              status: String(subscription.status ?? ''),
              plan: String(subscription.plan ?? ''),
              trialEndsAt: subscription.trial_ends_at ?? null,
              currentPeriodEnd: subscription.current_period_end ?? null,
            }
          : null
      }
    />
  );
}
