// A saved checkout link can carry an annual term and selected add-ons.
export const dynamic = 'force-dynamic';

import { Metadata } from 'next';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import Link from 'next/link';
import { PlansPageClient } from './PlansPageClient';
import { BASE_PLANS, getBasePlan } from '@/lib/store/platform-pricing';

export const metadata: Metadata = {
  title: 'Plans & Add-Ons',
  description:
    'Solo, Business, and Professional plans from $29/month. Add AI assistants, LMS, course building, workforce, apprenticeship, testing, and business modules à la carte.',
  alternates: { canonical: 'https://store.elevateforhumanity.org/store/plans' },
};

export default async function StorePlansPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const plan = typeof params.plan === 'string' ? getBasePlan(params.plan)?.id : undefined;
  const addons = [params.addon, params.addons].flat().filter(Boolean).join(',');
  const interval = params.interval === 'annual' ? 'annual' : 'monthly';

  return (
    <div className="min-h-screen bg-white">
      <div className="max-w-7xl mx-auto px-4 py-4">
        <Breadcrumbs
          items={[
            { label: 'Store', href: '/store' },
            { label: 'Plans & Add-Ons' },
          ]}
        />
      </div>

      <section className="py-12 px-4 text-center border-b border-slate-200">
        <h1 className="text-4xl font-bold text-slate-900 mb-4">Start simple. Add power as you grow.</h1>
        <p className="text-lg text-slate-600 max-w-3xl mx-auto mb-6">
          Begin with a base plan, then add specialized AI assistants, Website Builder capacity, LMS, Course Builder, workforce, apprenticeship, employer and testing tools as your organization needs them.
        </p>
        <Link href="/store/trial" className="text-brand-blue-600 font-semibold hover:underline">
          Prefer a 14-day organization trial first? Start here →
        </Link>
      </section>

      {/*
        Server-rendered plan list: names, prices, and terms render in the
        initial HTML from the same pricing source the client below uses
        (BASE_PLANS in lib/store/platform-pricing), so the plans are visible
        to crawlers, text readers, and any visitor whose client script is
        slow or fails. /store/subscriptions redirects here, so this is the
        content that route delivers. PlansPageClient keeps the interactive
        selection, add-on, and checkout behavior as hydration on top.
      */}
      <section aria-labelledby="plans-pricing" className="py-12 px-4 border-b border-slate-200">
        <div className="max-w-7xl mx-auto">
          <h2 id="plans-pricing" className="text-2xl font-bold text-slate-900">Plans & pricing</h2>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {Object.values(BASE_PLANS).map((plan) => (
              <article key={plan.id} className="rounded-2xl border border-slate-200 p-5">
                <h3 className="text-lg font-bold text-slate-900">{plan.name}</h3>
                <p className="mt-1 text-3xl font-black text-slate-900">
                  ${plan.priceMonthly}
                  <span className="text-sm font-semibold text-slate-500">/month</span>
                </p>
                <p className="text-sm text-slate-600">
                  ${plan.priceAnnual}/year on annual billing
                </p>
                <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-slate-700">
                  {plan.featureBullets.map((bullet) => (
                    <li key={bullet}>{bullet}</li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </div>
      </section>

      <PlansPageClient
        key={JSON.stringify([plan, addons, interval])}
        initialPlan={plan}
        initialAddons={addons}
        initialInterval={interval}
      />
    </div>
  );
}
