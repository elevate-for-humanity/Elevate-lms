import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { INVICTA_APP_SLUG } from '@/lib/invicta/plans';
import { INVICTA_TRIAL } from '@/lib/invicta/credit-policy';
import { INVICTA_USER_AGREEMENT_URL } from '@/lib/invicta/user-agreement';
import { INVICTA_ADDENDUM_URL } from '@/lib/invicta/addendum';
import { INVICTA_REFUND_POLICY_URL } from '@/lib/invicta/refund-policy';
import { InvictaPurchasePanel } from '@/apps/marketing/components/invicta/InvictaPurchasePanel';

export const metadata: Metadata = {
  title: 'Start Your Invicta Free Trial | Elevate for Humanity',
  description: `Start the ${INVICTA_TRIAL.days}-day Invicta free trial with ${INVICTA_TRIAL.credits} trial credits. Accept the Invicta User Agreement to begin — your acceptance is recorded before the trial starts.`,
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
  if (!user) redirect('/login?redirect=/apps/invicta/start-trial');

  const { data: existing } = await supabase
    .from('user_app_subscriptions')
    .select('id, status')
    .eq('user_id', user.id)
    .eq('app_slug', INVICTA_APP_SLUG)
    .maybeSingle();

  if (existing) redirect('/apps/invicta/studio');

  return (
    <main className="min-h-screen bg-white text-slate-950">
      <section className="bg-black px-4 py-12 text-center text-white">
        <Image
          src="/images/invicta/phoenix-mark.png"
          alt="Invicta — the golden phoenix"
          width={793}
          height={892}
          priority
          className="mx-auto h-28 w-auto"
        />
        <p className="mt-5 text-sm font-black uppercase tracking-widest text-amber-400">
          Invicta free trial
        </p>
        <h1 className="mt-3 text-4xl font-black tracking-tight text-white sm:text-5xl">
          Start your {INVICTA_TRIAL.days}-day free trial
        </h1>
        <p className="mx-auto mt-5 max-w-2xl leading-7 text-slate-300">
          The trial includes {INVICTA_TRIAL.credits} trial credits, granted to your credit
          wallet and recorded in your credit ledger. No charge is made for starting or ending
          a trial. When the trial ends, access to studio work stops unless you hold a paid
          subscription, and trial credits do not carry into a paid plan.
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
