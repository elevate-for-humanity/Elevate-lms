import { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { DollarSign, Check, Clock } from 'lucide-react';
import { startAppTrial } from '@/lib/trial/start-app-trial';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Start Free Trial - Grants Discovery | Elevate Apps',
  description: 'Start your 14-day free trial of Grants Discovery.',
};

async function startTrial() {
  'use server';

  const supabase = await createClient();
  const verifiedSession2 = await getVerifiedUser(supabase);
  if (verifiedSession2.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession2.user;
  if (!user) redirect('/login?redirect=/apps/grants/start-trial');

  const result = await startAppTrial(user.id, 'grants', supabase);
  if (result.status === 'exists') redirect('/apps/grants');
  if (result.status === 'error') redirect('/apps/grants/start-trial?error=failed');
  redirect('/apps/grants?welcome=true');
}

export default async function StartTrialPage() {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  if (!user) redirect('/login?redirect=/apps/grants/start-trial');

  const { data: existing } = await supabase
    .from('user_app_subscriptions')
    .select('id')
    .eq('user_id', user.id)
    .eq('app_slug', 'grants')
    .maybeSingle();

  if (existing) redirect('/apps/grants');

  const features = [
    'Search federal, state & foundation grants',
    'AI-powered grant matching',
    'Application tracking',
    'Deadline reminders',
    'Budget management',
    'Email support',
  ];

  return (
    <div className="min-h-screen bg-brand-green-800 flex items-center justify-center p-4">
      <div className="max-w-lg w-full">
        <div className="text-center mb-8">
          <div className="w-16 h-16 bg-white rounded-2xl flex items-center justify-center mx-auto mb-4">
            <DollarSign className="w-10 h-10 text-brand-green-900" />
          </div>
          <h1 className="text-3xl font-black text-white mb-2">Grants Discovery</h1>
          <p className="text-brand-green-200">Find & Win More Funding</p>
        </div>

        <div className="bg-white rounded-2xl p-8 shadow-2xl">
          <div className="text-center mb-6">
            <div className="inline-flex items-center gap-2 bg-brand-green-100 text-brand-green-800 px-4 py-2 rounded-full text-sm font-bold mb-4">
              <Clock className="w-4 h-4" />
              14-Day Free Trial
            </div>
            <h2 className="text-2xl font-bold text-slate-900">Start Your Free Trial</h2>
            <p className="text-slate-600 mt-2">No credit card required.</p>
          </div>

          <ul className="space-y-3 mb-8">
            {features.map((feature, i) => (
              <li key={i} className="flex items-center gap-3">
                <Check className="w-5 h-5 text-brand-green-500 flex-shrink-0" />
                <span className="text-slate-700">{feature}</span>
              </li>
            ))}
          </ul>

          <form action={startTrial}>
            <button type="submit" className="w-full bg-brand-green-600 text-white py-4 rounded-xl font-bold text-lg hover:bg-brand-green-700 transition">
              Start Free Trial
            </button>
          </form>

          <p className="text-center text-sm text-slate-500 mt-4">
            By starting a trial, you agree to our <Link href="/legal" className="text-brand-green-600 hover:underline">Terms</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
