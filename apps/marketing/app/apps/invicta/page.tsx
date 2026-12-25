import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, Bot, Eye, GitBranch, KeyRound, PauseCircle, ShieldCheck } from 'lucide-react';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getInvictaPlans, INVICTA_APP_SLUG, type InvictaPlan } from '@/lib/invicta/plans';
import { INVICTA_TRIAL } from '@/lib/invicta/credit-policy';
import { INVICTA_USER_AGREEMENT_URL } from '@/lib/invicta/user-agreement';
import { INVICTA_REFUND_POLICY_URL } from '@/lib/invicta/refund-policy';
import { getProducts, type Product } from '@/lib/store/db';
import {
  InvictaPurchasePanel,
  InvictaCreditPacksSection,
  type InvictaCreditPack,
} from '@/apps/marketing/components/invicta/InvictaPurchasePanel';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Invicta — Autonomous Coding Studio | Elevate for Humanity',
  description:
    'Invicta is Elevate\u2019s autonomous coding studio. Direct a job and the PARIS agent team — with ELLIE, LIZZY and ZORA — builds, repairs and ships it inside your own GitHub repository and Supabase project, with every job recorded in a run ledger you can inspect.',
  keywords: [
    'autonomous coding studio',
    'AI coding agents',
    'Invicta',
    'PARIS agent team',
    'Elevate for Humanity',
  ],
  alternates: { canonical: 'https://www.elevateforhumanity.org/apps/invicta' },
  icons: {
    icon: [
      { url: '/icons/invicta/favicon-48.png', sizes: '48x48', type: 'image/png' },
      { url: '/icons/invicta/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/icons/invicta/favicon.ico', sizes: '16x16 32x32 48x48' },
    ],
    apple: [{ url: '/icons/invicta/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  openGraph: {
    title: 'Invicta — Autonomous Coding Studio | Elevate for Humanity',
    description:
      'Direct the job. The PARIS team builds, repairs and ships it — inside your own accounts, on a run ledger you can inspect.',
    url: 'https://www.elevateforhumanity.org/apps/invicta',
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

const agentTeam = [
  {
    name: 'PARIS',
    role: 'Engineering lead',
    desc: 'Plans each job, writes and repairs the code, and ships the work in your repository.',
  },
  {
    name: 'ELLIE',
    role: 'Support',
    desc: 'Keeps you oriented while work runs — status, questions, and next steps.',
  },
  {
    name: 'LIZZY',
    role: 'Admin & media',
    desc: 'Handles the administrative and media work around a job so the build stays moving.',
  },
  {
    name: 'ZORA',
    role: 'QA & compliance',
    desc: 'Checks the work against quality and compliance standards before it is called done.',
  },
];

const howItWorks = [
  {
    title: 'Direct a job',
    desc: 'Describe the software work you want — a build, a repair, a change — in the Invicta studio.',
  },
  {
    title: 'The PARIS team builds, repairs, and ships',
    desc: 'PARIS leads the job with ELLIE, LIZZY, and ZORA. Studio work is metered in credits; a standard autonomous job costs 2 credits.',
  },
  {
    title: 'Inspect the run ledger',
    desc: 'Every job Invicta runs is recorded in a run ledger you can inspect — what ran, what it produced, and what it cost in credits.',
  },
];

const onboarding = [
  {
    title: 'Subscribe or start the free trial',
    desc: `Start the ${INVICTA_TRIAL.days}-day free trial (includes ${INVICTA_TRIAL.credits} trial credits) or pick a plan below. Accepting the Invicta User Agreement is part of starting — your acceptance is recorded.`,
  },
  {
    title: 'Connect your GitHub and Supabase',
    desc: 'This is the one authorization step you do. Invicta works only through the connections and permissions you grant, and you can disconnect a connected account at any time.',
  },
  {
    title: 'Invicta sets up your workspace',
    desc: 'Invicta automatically creates your repository and your Supabase project, inside your own connected accounts.',
  },
  {
    title: 'Direct your first job',
    desc: 'Open the studio, describe the work, and watch it land in your repository — recorded in your run ledger.',
  },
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
        const metadata = (product as unknown as { metadata?: { credits?: unknown } }).metadata;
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

function formatCell(value: number | null, singular: string, plural: string): string {
  if (value === null) return 'Unlimited';
  return `${value} ${value === 1 ? singular : plural}`;
}

export default async function InvictaPage() {
  const [plans, packs] = await Promise.all([loadPlans(), loadCreditPacks()]);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Invicta',
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'Web',
    url: 'https://www.elevateforhumanity.org/apps/invicta',
    description:
      'Autonomous coding studio by Elevate for Humanity. The PARIS agent team builds, repairs and ships software work inside your own connected accounts, recorded in an inspectable run ledger.',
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

      {/* Hero */}
      <section className="border-b border-amber-500/30 bg-black px-4 py-10 text-white sm:py-14">
        <div className="mx-auto grid max-w-6xl items-center gap-10 lg:grid-cols-[1fr_380px]">
          <div>
            <p className="text-sm font-black uppercase tracking-widest text-amber-400">
              Invicta by Elevate for Humanity
            </p>
            <h1 className="mt-3 max-w-3xl text-4xl font-black tracking-tight text-white sm:text-5xl lg:text-6xl">
              An autonomous coding studio that works in your accounts — not ours
            </h1>
            <p className="mt-6 max-w-2xl text-base font-medium leading-7 text-slate-300 sm:text-lg">
              Invicta is Elevate&apos;s autonomous coding studio. You direct a job; the agent team —
              PARIS, with ELLIE, LIZZY, and ZORA — builds, repairs, and ships it inside your own
              connected accounts and workspaces. Every job is recorded in a run ledger you can
              inspect.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                href="/apps/invicta/start-trial"
                className="rounded-xl bg-amber-500 px-6 py-3 font-black text-slate-950 hover:bg-amber-400"
              >
                Start free trial
              </Link>
              <Link
                href="/apps/invicta/studio"
                className="rounded-xl border-2 border-amber-500/70 bg-black px-6 py-3 font-bold text-amber-300 hover:bg-amber-500/10"
              >
                Open the Invicta app
              </Link>
              <Link
                href="#plans"
                className="rounded-xl border-2 border-slate-700 bg-black px-6 py-3 font-black text-white hover:bg-slate-900"
              >
                See plans
              </Link>
            </div>
            <p className="mt-5 text-sm font-semibold text-slate-400">
              {INVICTA_TRIAL.days}-day free trial · {INVICTA_TRIAL.credits} trial credits included ·
              no charge for starting or ending a trial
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

      {/* Isolation promise */}
      <section className="border-b border-slate-200 bg-slate-950 px-4 py-14 text-white">
        <div className="mx-auto max-w-6xl">
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-8 w-8 text-amber-400" />
            <h2 className="text-3xl font-black">Your code stays yours — in your accounts</h2>
          </div>
          <p className="mt-4 max-w-3xl leading-7 text-slate-200">
            Every Invicta customer gets <strong>their own GitHub repository</strong> and{' '}
            <strong>their own Supabase project</strong>, created in the customer&apos;s own
            connected accounts. Work happens inside your accounts and workspaces, through the
            connections and permissions you grant. No customer code or data lives in
            Elevate&apos;s systems.
          </p>
          <div className="mt-8 grid gap-6 md:grid-cols-3">
            <article className="rounded-2xl border border-slate-700 bg-slate-900 p-6">
              <GitBranch className="h-7 w-7 text-amber-400" />
              <h3 className="mt-4 text-lg font-black">Your repository</h3>
              <p className="mt-2 text-sm leading-6 text-slate-300">
                Invicta builds in a GitHub repository that belongs to you, under your GitHub
                account. What Invicta produces inside your connected accounts belongs to you.
              </p>
            </article>
            <article className="rounded-2xl border border-slate-700 bg-slate-900 p-6">
              <KeyRound className="h-7 w-7 text-amber-400" />
              <h3 className="mt-4 text-lg font-black">Your Supabase project</h3>
              <p className="mt-2 text-sm leading-6 text-slate-300">
                Your data lives in your own Supabase project. You may disconnect a connected
                account at any time; disconnecting stops future work through that connection.
              </p>
            </article>
            <article className="rounded-2xl border border-slate-700 bg-slate-900 p-6">
              <Eye className="h-7 w-7 text-amber-400" />
              <h3 className="mt-4 text-lg font-black">Elevate is the CRM only</h3>
              <p className="mt-2 text-sm leading-6 text-slate-300">
                The Elevate platform keeps the business record — your subscription, trial,
                credits, billing, and run ledger. Your code and your data are not stored here.
              </p>
            </article>
          </div>
        </div>
      </section>

      {/* Agent team */}
      <section className="px-4 py-16">
        <div className="mx-auto max-w-6xl">
          <div className="flex items-center gap-3">
            <Bot className="h-8 w-8 text-amber-700" />
            <h2 className="text-3xl font-black text-slate-950">The agent team</h2>
          </div>
          <p className="mt-3 max-w-3xl leading-7 text-slate-700">
            One team, four roles. PARIS conducts the work; ELLIE, LIZZY, and ZORA run together
            with it — none of them blocks on another&apos;s verdict.
          </p>
          <div className="mt-8 grid gap-6 md:grid-cols-2 lg:grid-cols-4">
            {agentTeam.map((agent) => (
              <article key={agent.name} className="rounded-2xl border border-slate-300 bg-white p-6 shadow-sm">
                <h3 className="text-xl font-black text-slate-950">{agent.name}</h3>
                <p className="mt-1 text-sm font-bold uppercase tracking-wide text-amber-700">{agent.role}</p>
                <p className="mt-3 font-medium leading-7 text-slate-700">{agent.desc}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="border-y border-slate-200 bg-slate-50 px-4 py-14">
        <div className="mx-auto max-w-5xl">
          <h2 className="text-3xl font-black text-slate-950">How it works</h2>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {howItWorks.map((step, index) => (
              <div key={step.title} className="rounded-xl border border-slate-300 bg-white p-5">
                <div className="text-sm font-black text-amber-700">{index + 1}</div>
                <div className="mt-2 font-black text-slate-950">{step.title}</div>
                <p className="mt-2 text-sm font-medium leading-6 text-slate-700">{step.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Onboarding / auto-provisioning */}
      <section className="px-4 py-14">
        <div className="mx-auto max-w-5xl">
          <h2 className="text-3xl font-black text-slate-950">How onboarding works</h2>
          <p className="mt-3 max-w-3xl leading-7 text-slate-700">
            There is exactly one step only you can do — connecting your accounts. Invicta handles
            the setup after that.
          </p>
          <div className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {onboarding.map((step, index) => (
              <div key={step.title} className="rounded-xl border border-slate-300 bg-white p-5 shadow-sm">
                <div className="text-sm font-black text-amber-700">Step {index + 1}</div>
                <div className="mt-2 font-black text-slate-950">{step.title}</div>
                <p className="mt-2 text-sm font-medium leading-6 text-slate-700">{step.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Run ledger promise */}
      <section className="border-y border-slate-200 bg-amber-50 px-4 py-14">
        <div className="mx-auto max-w-5xl">
          <h2 className="text-3xl font-black text-slate-950">The run-ledger promise</h2>
          <p className="mt-4 leading-7 text-slate-700">
            The Invicta User Agreement states it plainly: Invicta works only through the
            connections and permissions you grant, and{' '}
            <strong>every job it runs is recorded in a run ledger you can inspect</strong>. Every
            credit movement — grants, purchases, and spending — is written to your credit ledger
            as well, and your balance is the ledger-backed wallet balance. Nothing runs off the
            record.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link href={INVICTA_USER_AGREEMENT_URL} className="font-black text-amber-700 hover:underline">
              Read the Invicta User Agreement
            </Link>
            <Link href={INVICTA_REFUND_POLICY_URL} className="font-black text-amber-700 hover:underline">
              Read the Invicta Refund Policy
            </Link>
          </div>
        </div>
      </section>

      {/* Plans */}
      <section id="plans" className="px-4 py-16">
        <div className="mx-auto max-w-6xl">
          <div className="mb-10 text-center">
            <span className="inline-flex items-center gap-2 rounded-full bg-amber-100 px-4 py-2 text-sm font-bold text-amber-900">
              {INVICTA_TRIAL.days}-day free trial — {INVICTA_TRIAL.credits} credits included
            </span>
            <h2 className="mb-2 mt-4 text-3xl font-bold text-slate-900">Choose your Invicta plan</h2>
            <p className="mx-auto max-w-3xl text-slate-600">
              Plans bill monthly until canceled. Accept the Invicta User Agreement below to
              subscribe or to start the free trial — your acceptance is recorded before any
              payment or trial starts.
            </p>
          </div>
          <InvictaPurchasePanel
            plans={plans}
            redirectPath="/apps/invicta"
            trialDays={INVICTA_TRIAL.days}
            trialCredits={INVICTA_TRIAL.credits}
          />

          {plans.length > 0 && (
            <div className="mt-14 overflow-x-auto">
              <h3 className="text-2xl font-black text-slate-950">Plan comparison</h3>
              <table className="mt-5 w-full min-w-[640px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b-2 border-slate-300">
                    <th className="py-3 pr-4 font-black text-slate-950">Included</th>
                    {plans.map((plan) => (
                      <th key={plan.slug} className="py-3 pr-4 font-black text-slate-950">
                        {plan.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="font-medium text-slate-700">
                  <tr className="border-b border-slate-200">
                    <td className="py-3 pr-4 font-bold text-slate-900">Monthly price</td>
                    {plans.map((plan) => (
                      <td key={plan.slug} className="py-3 pr-4">
                        ${Number.isInteger(plan.priceMonthly) ? plan.priceMonthly : plan.priceMonthly.toFixed(2)}/mo
                      </td>
                    ))}
                  </tr>
                  <tr className="border-b border-slate-200">
                    <td className="py-3 pr-4 font-bold text-slate-900">Build credits / month</td>
                    {plans.map((plan) => (
                      <td key={plan.slug} className="py-3 pr-4">{plan.creditsMonthly}</td>
                    ))}
                  </tr>
                  <tr className="border-b border-slate-200">
                    <td className="py-3 pr-4 font-bold text-slate-900">Parallel sessions</td>
                    {plans.map((plan) => (
                      <td key={plan.slug} className="py-3 pr-4">
                        {formatCell(plan.parallelSessions, 'session', 'sessions')}
                      </td>
                    ))}
                  </tr>
                  <tr className="border-b border-slate-200">
                    <td className="py-3 pr-4 font-bold text-slate-900">Codebase repositories</td>
                    {plans.map((plan) => (
                      <td key={plan.slug} className="py-3 pr-4">
                        {formatCell(plan.codebaseRepos, 'repository', 'repositories')}
                      </td>
                    ))}
                  </tr>
                  <tr className="border-b border-slate-200">
                    <td className="py-3 pr-4 font-bold text-slate-900">Run replay retention</td>
                    {plans.map((plan) => (
                      <td key={plan.slug} className="py-3 pr-4">
                        {plan.replayRetentionDays === null
                          ? 'Unlimited'
                          : `${plan.replayRetentionDays} days`}
                      </td>
                    ))}
                  </tr>
                  <tr className="border-b border-slate-200">
                    <td className="py-3 pr-4 font-bold text-slate-900">Live apps</td>
                    {plans.map((plan) => (
                      <td key={plan.slug} className="py-3 pr-4">
                        {formatCell(plan.liveApps, 'app', 'apps')}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-3 pr-4 font-bold text-slate-900">Pooled credits</td>
                    {plans.map((plan) => (
                      <td key={plan.slug} className="py-3 pr-4">{plan.pooledCredits ? 'Yes' : '—'}</td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Credit packs */}
      <InvictaCreditPacksSection packs={packs} />

      {/* Credit lockdown */}
      <section className="px-4 py-14">
        <div className="mx-auto flex max-w-5xl items-start gap-4">
          <PauseCircle className="mt-1 h-8 w-8 flex-shrink-0 text-amber-700" />
          <div>
            <h2 className="text-3xl font-black text-slate-950">When credits run out, work pauses — nothing runs on empty</h2>
            <p className="mt-3 leading-7 text-slate-700">
              Studio work is metered in credits. When your trial credits or plan credits run
              out, job runs pause until you subscribe or buy a credit pack. Credit packs come in
              25, 100, and 250 credits, are added to your Invicta credit wallet, and never expire
              while your account remains open.
            </p>
          </div>
        </div>
      </section>

      {/* Legal / closing CTA */}
      <section className="border-t border-slate-200 bg-slate-50 px-4 py-14 text-center">
        <h2 className="text-3xl font-black text-slate-950">Start with {INVICTA_TRIAL.days} days free</h2>
        <p className="mx-auto mt-3 max-w-2xl leading-7 text-slate-700">
          The free trial includes {INVICTA_TRIAL.credits} trial credits. When the trial ends,
          studio access stops unless you hold a paid subscription. All Invicta purchases are
          non-refundable under the{' '}
          <Link href={INVICTA_REFUND_POLICY_URL} className="font-semibold underline">
            Invicta Refund Policy
          </Link>
          , which is part of the{' '}
          <Link href={INVICTA_USER_AGREEMENT_URL} className="font-semibold underline">
            Invicta User Agreement
          </Link>
          .
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link
            href="/apps/invicta/start-trial"
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-6 py-3 font-black text-slate-950 hover:bg-amber-400"
          >
            Start free trial <ArrowRight className="h-4 w-4" />
          </Link>
          <Link
            href="/apps/invicta/studio"
            className="inline-flex items-center gap-2 rounded-xl border-2 border-slate-900 bg-white px-6 py-3 font-black text-slate-950 hover:bg-slate-50"
          >
            Open the Invicta app <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
        <p className="mt-8 text-xs text-slate-500">
          Invicta is a product of Elevate for Humanity · App slug: {INVICTA_APP_SLUG}
        </p>
      </section>
    </main>
  );
}
