import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { getInvictaAccess } from '@/lib/invicta/access';
import { INVICTA_TRIAL_HELD_STATUS } from '@/lib/invicta/trial-hold';
import { INVICTA_APP_SLUG } from '@/lib/invicta/plans';
import { INVICTA_TRIAL } from '@/lib/invicta/credit-policy';
import { INVICTA_USER_AGREEMENT_URL } from '@/lib/invicta/user-agreement';
import { INVICTA_ADDENDUM_URL } from '@/lib/invicta/addendum';
import { INVICTA_REFUND_POLICY_URL } from '@/lib/invicta/refund-policy';
import { InvictaPurchasePanel } from '@/apps/marketing/components/invicta/InvictaPurchasePanel';

export const metadata: Metadata = {
  title: 'Start Your Invicta Free Trial | Elevate for Humanity',
  description: `Start the Invicta free trial: ${INVICTA_TRIAL.credits} build credits and ${INVICTA_TRIAL.workCredits} Browser work credits for up to ${INVICTA_TRIAL.days} days — whichever runs out first, the credits or the days, ends the trial. No card required. Accept the Invicta User Agreement to begin — your acceptance is recorded before the trial starts.`,
  robots: {
    index: false,
    follow: false,
  },
};

export const dynamic = 'force-dynamic';

export default async function InvictaStartTrialPage() {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  if (!user) redirect('/apps/invicta/signup?redirect=/apps/invicta/start-trial');

  const { data: existingRows } = await supabase
    .from('user_app_subscriptions')
    .select('id, status, trial_ends_at')
    .eq('user_id', user.id)
    .eq('app_slug', INVICTA_APP_SLUG)
    .order('created_at', { ascending: false })
    .limit(1);
  const existing = existingRows?.[0] ?? null;

  // The subscription-row read above can miss a live entitlement the Studio
  // itself honors (the Studio gates on getInvictaAccess). Gate on the same
  // source of truth so a customer whose trial is already running is told
  // so — and sent to the Studio — instead of being offered a second trial.
  // The same read activates a held pre-launch trial once launch day has
  // arrived (lib/invicta/trial-hold.ts) — launch day was December 27,
  // 2026 — so a held customer who returns lands in the Studio with a
  // live trial. The held state is read from that access result, not
  // from the row read above: the access gate's admin-backed sync sees
  // the held row even when the RLS-scoped row read cannot.
  const access = await getInvictaAccess(user.id, supabase);
  if (access.allowed) redirect('/apps/invicta/studio');

  if (existing && existing.status !== INVICTA_TRIAL_HELD_STATUS) {
    redirect('/apps/invicta/studio');
  }

  if (access.reason === 'trial_scheduled' || existing?.status === INVICTA_TRIAL_HELD_STATUS) {
    return (
      <main className="min-h-screen bg-white text-slate-950">
        <section className="border-b border-amber-100 bg-gradient-to-b from-amber-50 to-white px-4 py-12 text-center">
          <Image
            src="/images/invicta/invicta-logo-full.jpg"
            alt="Invicta — the golden phoenix above the name Invicta written in flames"
            width={1024}
            height={1024}
            priority
            className="mx-auto h-28 w-28 rounded-3xl object-cover shadow-xl shadow-amber-500/20 ring-1 ring-amber-500/40"
          />
          <p className="mt-5 text-sm font-black uppercase tracking-widest text-amber-700">
            Invicta free trial
          </p>
          <h1 className="mt-3 text-4xl font-black tracking-tight text-slate-950 sm:text-5xl">
            You&rsquo;re in — your trial is live
          </h1>
          <p className="mx-auto mt-5 max-w-2xl leading-7 text-slate-700">
            Invicta launched on <strong>December 27, 2026</strong> — your free
            trial, with {INVICTA_TRIAL.credits} build credits and {INVICTA_TRIAL.workCredits} Browser
            work credits for up to {INVICTA_TRIAL.days} days, starts today in full;
            whichever runs out first — the credits or the days — ends the trial.
            No charge is made for the trial. Head to the studio and direct your
            first job.
          </p>
          <p className="mt-8">
            <Link
              href="/apps/invicta/studio"
              className="inline-block rounded-full bg-slate-950 px-6 py-3 text-sm font-black text-white hover:bg-slate-800"
            >
              Open the Invicta studio
            </Link>
          </p>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-white text-slate-950">
      <section className="border-b border-amber-100 bg-gradient-to-b from-amber-50 to-white px-4 py-12 text-center">
        <Image
          src="/images/invicta/invicta-logo-full.jpg"
          alt="Invicta — the golden phoenix above the name Invicta written in flames"
          width={1024}
          height={1024}
          priority
          className="mx-auto h-28 w-28 rounded-3xl object-cover shadow-xl shadow-amber-500/20 ring-1 ring-amber-500/40"
        />
        <p className="mt-5 text-sm font-black uppercase tracking-widest text-amber-700">
          Invicta free trial
        </p>
        <h1 className="mt-3 text-4xl font-black tracking-tight text-slate-950 sm:text-5xl">
          Start your free trial
        </h1>
        <p className="mx-auto mt-5 max-w-2xl leading-7 text-slate-700">
          The trial includes {INVICTA_TRIAL.credits} build credits and {INVICTA_TRIAL.workCredits} Browser work credits, granted to your credit
          wallets and recorded in your credit ledger, and runs for up to {INVICTA_TRIAL.days} days. The two purses never mix: build credits run Studio jobs, work credits run the Browser. Whichever runs out
          first — the credits or the days — ends the trial. No card is required, and no charge is made for starting or ending
          a trial. When the trial ends, access to studio work stops unless you hold a paid
          subscription or a positive balance of purchased credits; with purchased credits you keep working pay-as-you-go until the balance reaches zero, and you can add credits at any time to keep going without a plan. Trial credits do not carry into a paid plan.
        </p>
      </section>
      <section className="px-4 py-14">
        <div className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-slate-50 p-6 text-left">
          <h2 className="text-lg font-black text-slate-950">What happens next</h2>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm font-medium leading-6 text-slate-700">
            <li>
              Accept the{' '}
              <Link href={INVICTA_USER_AGREEMENT_URL} className="font-semibold underline">
                Invicta User Agreement
              </Link>{' '}
              and the{' '}
              <Link href={INVICTA_ADDENDUM_URL} className="font-semibold underline">
                Invicta Terms Addendum
              </Link>{' '}
              below and start the trial — each acceptance is an explicit checkbox step, never
              automatic, and both acceptances are recorded before the trial starts.
            </li>
            <li>Connect your GitHub and Supabase — the one authorization step you do.</li>
            <li>
              Invicta automatically creates your repository and your Supabase project in your
              own accounts. Your code and data stay in your accounts; Elevate keeps only the
              subscription, trial, credit, billing, and run-ledger record.
            </li>
            <li>Direct your first job in the studio. Every job is recorded in your run ledger.</li>
          </ol>
          <p className="mt-4 text-sm leading-6 text-slate-600">
            Studio work is metered in credits — a standard autonomous job costs 2 credits. When
            your trial credits run out, job runs pause until you subscribe or buy a credit pack.
            The{' '}
            <Link href={INVICTA_REFUND_POLICY_URL} className="font-semibold underline">
              Invicta Refund Policy
            </Link>{' '}
            is part of the agreement.
          </p>
        </div>

        <div className="mt-10">
          <InvictaPurchasePanel
            plans={[]}
            mode="trial"
            redirectPath="/apps/invicta/start-trial"
            trialDays={INVICTA_TRIAL.days}
            trialCredits={INVICTA_TRIAL.credits}
            trialWorkCredits={INVICTA_TRIAL.workCredits}
            trialSuccessHref="/apps/invicta/studio"
          />
        </div>

        <p className="mt-10 text-center text-sm text-slate-600">
          Prefer to subscribe now?{' '}
          <Link href="/apps/invicta#plans" className="font-black text-amber-700 hover:underline">
            Compare Invicta plans
          </Link>
        </p>
      </section>
    </main>
  );
}
