import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, Eye, GitBranch, KeyRound, PauseCircle, ShieldCheck } from 'lucide-react';
import { SubscriptionAccessNotice } from '@/components/store/SubscriptionAccessNotice';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getInvictaPlans, type InvictaPlan } from '@/lib/invicta/plans';
import { INVICTA_TRIAL } from '@/lib/invicta/credit-policy';
import { INVICTA_USER_AGREEMENT_URL } from '@/lib/invicta/user-agreement';
import { INVICTA_REFUND_POLICY_URL } from '@/lib/invicta/refund-policy';
import { getProducts, type Product } from '@/lib/store/db';
import {
  InvictaPurchasePanel,
  InvictaCreditPacksSection,
  InvictaWorkCreditPacksSection,
  type InvictaCreditPack,
  type InvictaWorkCreditPack,
} from '@/apps/marketing/components/invicta/InvictaPurchasePanel';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Invicta — Autonomous Coding Studio | Elevate Store',
  description:
    'Direct a job and the PARIS agent team builds, repairs and ships it inside your own GitHub repository and Supabase project. Start with a free trial — 20 studio credits plus 5 Browser work credits for up to 14 days, whichever runs out first — then choose the plan with the credits and capacity you need.',
  keywords: [
    'autonomous coding studio',
    'AI coding agents',
    'Invicta',
    'PARIS agent team',
    'software development subscription',
  ],
  alternates: { canonical: 'https://store.elevateforhumanity.org/store/apps/invicta' },
  icons: {
    icon: [
      { url: '/icons/invicta/favicon-48.png', sizes: '48x48', type: 'image/png' },
      { url: '/icons/invicta/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/icons/invicta/favicon.ico', sizes: '16x16 32x32 48x48' },
    ],
    apple: [{ url: '/icons/invicta/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  openGraph: {
    title: 'Invicta — Autonomous Coding Studio | Elevate Store',
    description:
      'Your repository, your Supabase project, your code. The PARIS team builds and ships inside your own accounts, on a run ledger you can inspect.',
    url: 'https://store.elevateforhumanity.org/store/apps/invicta',
    type: 'website',
    images: [
      {
        url: 'https://www.elevateforhumanity.org/images/invicta/invicta-phoenix-gold-wordmark.jpg',
        width: 1024,
        height: 1024,
        alt: 'Invicta — the golden phoenix',
      },
    ],
  },
};

const features = [
  {
    icon: GitBranch,
    title: 'Your own GitHub repository',
    desc: 'Every customer gets their own GitHub repository in their own connected account. Invicta builds there — what it produces in your accounts belongs to you.',
  },
  {
    icon: KeyRound,
    title: 'Your own Supabase project',
    desc: 'Your data lives in your own Supabase project, not in Elevate\u2019s systems. Disconnect a connected account at any time and future work through it stops.',
  },
  {
    icon: Eye,
    title: 'An inspectable run ledger',
    desc: 'Every job Invicta runs is recorded in a run ledger you can inspect, and every credit movement is written to your credit ledger.',
  },
  {
    icon: ShieldCheck,
    title: 'Only the permissions you grant',
    desc: 'Invicta works only through the connections and permissions you grant. The Elevate platform is the CRM only: subscriptions, trials, credits, billing, and the run ledger.',
  },
  {
    icon: PauseCircle,
    title: 'Credits control the work',
    desc: 'Studio work is metered in credits — a standard autonomous job costs 2 credits. When credits run out, job runs pause until you subscribe or buy a credit pack.',
  },
];

const howItWorks = [
  'Start the free trial or subscribe',
  'Connect your GitHub and Supabase',
  'Invicta creates your repository and Supabase project',
  'Direct jobs — the PARIS team builds and ships',
];

async function loadPlans(): Promise<InvictaPlan[]> {
  try {
    const db = await requireAdminClient();
    return await getInvictaPlans(db);
  } catch {
    return [];
  }
}

async function loadCreditPacks(): Promise<InvictaCreditPack[]> {
  try {
    const products = await getProducts({ category: 'invicta-credits' });
    return products
      .filter((product: Product) => product.is_active)
      .map((product: Product) => {
        const metadata = (product as unknown as { metadata?: { credits?: number } }).metadata;
        return {
          slug: product.slug,
          name: product.name,
          description: product.description ?? null,
          priceCents:
            typeof product.price_cents === 'number'
              ? product.price_cents
              : Math.round((product.price ?? 0) * 100),
          credits: typeof metadata?.credits === 'number' ? metadata.credits : null,
        };
      });
  } catch {
    return [];
  }
}

async function loadWorkCreditPacks(): Promise<InvictaWorkCreditPack[]> {
  try {
    const products = await getProducts({ category: 'invicta-work-credits' });
    return products
      .filter((product: Product) => product.is_active)
      .map((product: Product) => {
        const metadata = (product as unknown as {
          metadata?: { credits?: number; autopay_price_cents?: number };
        }).metadata;
        return {
          slug: product.slug,
          name: product.name,
          description: product.description ?? null,
          priceCents:
            typeof product.price_cents === 'number'
              ? product.price_cents
              : Math.round((product.price ?? 0) * 100),
          autopayPriceCents:
            typeof metadata?.autopay_price_cents === 'number'
              ? metadata.autopay_price_cents
              : null,
          credits: typeof metadata?.credits === 'number' ? metadata.credits : null,
        };
      });
  } catch {
    return [];
  }
}

export default async function InvictaStorePage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string; payment?: string }>;
}) {
  const { reason, payment } = await searchParams;
  const [plans, packs, workPacks] = await Promise.all([
    loadPlans(),
    loadCreditPacks(),
    loadWorkCreditPacks(),
  ]);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Elevate Invicta',
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'Web',
    url: 'https://store.elevateforhumanity.org/store/apps/invicta',
    description:
      'Autonomous coding studio. The PARIS agent team builds, repairs and ships software work inside your own connected GitHub and Supabase accounts, recorded in an inspectable run ledger.',
    offers: plans.map((plan) => ({
      '@type': 'Offer',
      price: String(plan.priceMonthly),
      priceCurrency: 'USD',
      category: `${plan.name} monthly subscription`,
    })),
  };

  return (
    <main className="min-h-screen bg-white text-slate-950">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <SubscriptionAccessNotice reason={reason} />
      {payment === 'cancelled' && (
        <section className="border-b border-amber-300 bg-amber-50 px-4 py-5" role="status" aria-live="polite">
          <div className="mx-auto max-w-6xl rounded-2xl border border-amber-300 bg-white p-5 shadow-sm">
            <p className="text-xs font-black uppercase tracking-[0.16em] text-amber-800">Checkout cancelled</p>
            <h2 className="mt-1 text-2xl font-black text-slate-950">Your checkout was cancelled — no charge was made</h2>
            <p className="mt-2 max-w-3xl leading-7 text-slate-700">
              You can pick a plan below whenever you are ready, or start the {INVICTA_TRIAL.days}-day
              free trial first.
            </p>
            <a href="#plans" className="mt-4 inline-flex rounded-xl bg-slate-950 px-5 py-3 font-black text-white hover:bg-slate-800">
              View Invicta plans
            </a>
          </div>
        </section>
      )}

      <section className="border-b border-amber-500/30 bg-black px-4 py-10 text-white sm:py-14">
        <div className="mx-auto grid max-w-6xl items-center gap-10 lg:grid-cols-[1fr_380px]">
          <div>
            <p className="text-sm font-black uppercase tracking-widest text-amber-400">
              Invicta by Elevate for Humanity
            </p>
            <h1 className="mt-3 max-w-3xl text-4xl font-black tracking-tight text-white sm:text-5xl lg:text-6xl">
              Invicta — the autonomous coding studio
            </h1>
            <p className="mt-6 max-w-2xl text-base font-medium leading-7 text-slate-300 sm:text-lg">
              Invicta is an autonomous coding studio operated by Elevate for Humanity. Its agent
              team — PARIS, with ELLIE, LIZZY, and ZORA — builds, repairs, and ships software work
              you direct, inside your own GitHub repository and your own Supabase project. No
              customer code or data lives in Elevate&apos;s systems; every job is recorded in a run
              ledger you can inspect.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/apps/invicta/start-trial" className="rounded-xl bg-amber-500 px-6 py-3 font-black text-slate-950 hover:bg-amber-400">
                Start {INVICTA_TRIAL.days}-day trial
              </Link>
              <Link href="/apps/invicta/studio" className="rounded-xl border-2 border-amber-500/70 bg-black px-6 py-3 font-bold text-amber-300 hover:bg-amber-500/10">
                Open Invicta
              </Link>
              <Link href="/apps/invicta" className="rounded-xl border-2 border-slate-700 bg-black px-6 py-3 font-black text-white hover:bg-slate-900">
                Full product page
              </Link>
            </div>
            <p className="mt-5 text-sm font-semibold text-slate-400">
              Free trial · {INVICTA_TRIAL.credits} studio credits + {INVICTA_TRIAL.workCredits} Browser work credits included, for up to {INVICTA_TRIAL.days} days — whichever runs out first ends the trial ·
              works in your own GitHub and Supabase · no charge to start or end a trial
            </p>
          </div>
          <div className="mx-auto w-full max-w-[380px]">
            <Image
              src="/images/invicta/invicta-phoenix-gold-wordmark.jpg"
              alt="Invicta — the golden phoenix breathing the name Invicta in gold"
              width={1024}
              height={1024}
              priority
              className="w-full rounded-3xl shadow-2xl shadow-amber-500/10 ring-1 ring-amber-500/40"
            />
          </div>
        </div>
      </section>

      <section className="border-b border-slate-200 bg-amber-50 px-4 py-14">
        <div className="mx-auto max-w-6xl">
          <p className="text-xs font-black uppercase tracking-[0.22em] text-amber-700">
            The free trial
          </p>
          <h2 className="mt-2 text-3xl font-black text-slate-950">Try Invicta before you subscribe.</h2>
          <p className="mt-4 max-w-3xl leading-7 text-slate-700">
            The Invicta trial includes {INVICTA_TRIAL.credits} build credits and {INVICTA_TRIAL.workCredits} Browser
            work credits, in two separate purses, and runs for up to {INVICTA_TRIAL.days} days —
            whichever runs out first, the credits or the days, ends the trial. The grant is
            recorded in your credit ledger. No charge is made for starting or
            ending a trial. When the trial ends, access to studio work stops unless you hold a
            paid subscription or a positive balance of purchased credits — with purchased
            credits you keep working pay-as-you-go until the balance reaches zero, and you
            can add credits at any time to keep going without a plan — and
            trial credits do not carry into a paid plan.
          </p>
          <Link
            href="/apps/invicta/start-trial"
            className="mt-6 inline-flex items-center gap-2 rounded-xl bg-amber-500 px-6 py-3 font-black text-slate-950 hover:bg-amber-400"
          >
            Start the free trial <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </section>

      <section className="px-4 py-16">
        <div className="mx-auto max-w-6xl">
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {features.map((feature) => (
              <article key={feature.title} className="rounded-2xl border border-slate-300 bg-white p-6 shadow-sm">
                <feature.icon className="h-7 w-7 text-amber-700" />
                <h2 className="mt-5 text-xl font-black text-slate-950">{feature.title}</h2>
                <p className="mt-2 font-medium leading-7 text-slate-700">{feature.desc}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="border-y border-slate-200 bg-slate-50 px-4 py-14">
        <div className="mx-auto max-w-5xl">
          <h2 className="text-3xl font-black text-slate-950">How onboarding works</h2>
          <div className="mt-8 grid gap-4 md:grid-cols-4">
            {howItWorks.map((step, index) => (
              <div key={step} className="rounded-xl border border-slate-300 bg-white p-5">
                <div className="text-sm font-black text-amber-700">{index + 1}</div>
                <div className="mt-2 font-black text-slate-950">{step}</div>
              </div>
            ))}
          </div>
          <p className="mt-6 text-sm font-medium leading-6 text-slate-700">
            Connecting your GitHub and Supabase is the one authorization step you do. After that,
            Invicta automatically creates your repository and your Supabase project in your own
            accounts — then you direct your first job.
          </p>
        </div>
      </section>

      <div id="plans" className="px-4 py-16">
        <div className="mx-auto max-w-6xl">
          <div className="mb-10 text-center">
            <h2 className="mb-2 text-3xl font-bold text-slate-900">Choose your Invicta plan</h2>
            <p className="mx-auto max-w-3xl text-slate-600">
              Plans bill monthly until canceled. Accept the Invicta User Agreement below to
              subscribe or start the free trial — acceptance is recorded before any payment or
              trial starts. Invicta purchases are covered by the Invicta Refund Policy — if we
              fail it, you don’t pay for it.
            </p>
          </div>
          <InvictaPurchasePanel
            plans={plans}
            redirectPath="/store/apps/invicta"
            trialDays={INVICTA_TRIAL.days}
            trialCredits={INVICTA_TRIAL.credits}
            trialWorkCredits={INVICTA_TRIAL.workCredits}
          />
        </div>
      </div>

      <InvictaCreditPacksSection packs={packs} />

      <InvictaWorkCreditPacksSection packs={workPacks} />

      <section className="px-4 py-14">
        <div className="mx-auto max-w-5xl">
          <h2 className="text-2xl font-black text-slate-950">The terms, in the open</h2>
          <p className="mt-3 leading-7 text-slate-700">
            The{' '}
            <Link href={INVICTA_USER_AGREEMENT_URL} className="font-semibold underline">
              Invicta User Agreement
            </Link>{' '}
            covers the service, your account and connections, subscriptions and recurring
            billing, credits, the free trial, and the run-ledger record. The{' '}
            <Link href={INVICTA_REFUND_POLICY_URL} className="font-semibold underline">
              Invicta Refund Policy
            </Link>{' '}
            is part of that agreement: if we fail it, you don’t pay for it — the policy states
            when refunds are made.
          </p>
        </div>
      </section>

      <section className="px-4 py-14 text-center">
        <Link href="/apps/invicta/start-trial" className="inline-flex items-center gap-2 font-black text-amber-700 hover:underline">
          Start the Invicta trial <ArrowRight className="h-4 w-4" />
        </Link>
      </section>
    </main>
  );
}
