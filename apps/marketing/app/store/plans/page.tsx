// A saved checkout link can carry an annual term and selected add-ons.
export const dynamic = 'force-dynamic';

import { Metadata } from 'next';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import Link from 'next/link';
import { PlansPageClient } from './PlansPageClient';
import { getBasePlan } from '@/lib/store/platform-pricing';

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
        PlansPageClient renders the plan cards itself (server-rendered on
        first paint, then interactive: interval toggle, add-ons, saved
        checkout restore), all from BASE_PLANS in lib/store/platform-pricing.
        /store/subscriptions redirects here, so this is the content that
        route delivers. A second static plan list on this page duplicated
        every plan heading and price for visitors and broke the
        price-agreement contract; it was removed — one plan list only.
      */}
      <PlansPageClient
        key={JSON.stringify([plan, addons, interval])}
        initialPlan={plan}
        initialAddons={addons}
        initialInterval={interval}
      />
    </div>
  );
}
