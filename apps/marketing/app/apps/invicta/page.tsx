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
import { InvictaRunDemo } from '@/apps/marketing/components/invicta/InvictaRunDemo';
import { InvictaReveal } from '@/apps/marketing/components/invicta/InvictaReveal';
import { InvictaInstallButton } from '@/apps/marketing/components/invicta/InvictaInstallButton';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Invicta — Autonomous Coding Studio | Elevate for Humanity',
  description:
    'Invicta is Elevate\u2019s autonomous coding studio. Direct a job and the PARIS agent team — with ELLIE, LIZZY and ZORA — builds, repairs and ships it inside your own GitHub repository and Supabase project, with every job recorded in a run ledger you can inspect.',
  keywords: [
    'autonomous coding studio',
    'AI coding agents',
    'AI coding app',
    'autonomous AI developer',
    'AI website builder',
    'build an app with AI',
    'Invicta app',
    'Invicta download',
    'joininvicta',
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
        url: 'https://www.elevateforhumanity.org/images/invicta/invicta-logo-full.jpg',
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
    desc: 'Describe the software work you want — a build, a repair, a change — in plain words, in the Invicta app.',
  },
  {
    title: 'The PARIS team builds, repairs, and ships',
    desc: 'PARIS leads the job with ELLIE, LIZZY, and ZORA, inside your own connected accounts. Studio work is metered in credits; a standard autonomous job costs 2 credits.',
  },
  {
    title: 'Inspect the run ledger',
    desc: 'Every job Invicta runs is recorded in a run ledger you can inspect — what ran, what it produced, and what it cost in credits — alongside the shipped result.',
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

/**
 * Real jobs the agent team completed on Elevate for Humanity's own
 * production platform, documented end to end (Dec 24, 2026). Every
 * number below is quoted from the job's own record — the repair
 * reports and merge records in the platform's operations files.
 */
const realWork = [
  {
    title: 'A lesson page section that never appeared',
    asked:
      'The \u201CChapter equipment exploration\u201D section on the HVAC lesson page never showed for learners. The acceptance test failed on all five browser engines — find the cause and fix it.',
    done:
      'Three suspected causes were ruled out with evidence; the root cause was composition — the section was mounted inside a panel the page hides. One file changed (+7/\u22121): the section now mounts directly under the lesson workspace.',
    verified:
      'The old layout reproduced the failure in the playback harness; the fixed layout passes at 1440px and 390px, with part selection working (\u201CSelected part: Air filter\u201D). Suites 14/14, 9/9, and 4/4; LMS typecheck 0 diagnostics.',
  },
  {
    title: 'An acceptance suite that failed before any test ran',
    asked:
      'The release\u2019s portal acceptance suite failed in all five legs before a single browser test executed — find out why and fix it.',
    done:
      'The contract test\u2019s expected list still counted 18 sign-in bindings; the job had gained a 19th — a WorkOne fixture reference, not a credential. The binding is now listed explicitly, and the exact-match check kept its strictness.',
    verified:
      'Contract suite 16/16 locally (CI had run 15/16); neighboring suites 10/10. Before the fix, browser tests executed: zero, in every leg.',
  },
  {
    title: 'A workbook test that kept timing out',
    asked:
      'The bookkeeping workbook acceptance test failed at the same navigation assertions three runs in a row — determine whether the product or the test is at fault.',
    done:
      'Log timing evidence showed the navigation works and its latency straddles the test\u2019s 5-second default, while the spec\u2019s own standard for navigations is 45 seconds. All seven remaining 5-second assertions were aligned to the spec\u2019s own 45-second standard.',
    verified:
      'Every URL expectation byte-identical — no assertion weakened. The corrected spec collects under the exact CI gating settings.',
  },
  {
    title: 'Remove a payment provider from the whole platform',
    asked: 'Take Stripe out of the platform entirely — billing is QuickBooks and PayPal only.',
    done:
      '272 files changed (+748/\u22128,860): the Stripe library, webhook handler, and provider options removed; two migrations narrow the billing tables\u2019 provider lists to QuickBooks and PayPal.',
    verified:
      'A live-data check (read twice) caught 3 historical \u201Cstripe\u201D rows that would have failed a migration at apply time; that one alteration was amended out before landing, every other statement byte-identical. After the merge: the Stripe library is absent from main, and all 95 billing invoices on record are QuickBooks.',
  },
  {
    title: 'Repairs that were dispatched but never ran',
    asked:
      'PARIS repair jobs were being dispatched and dying before executing a single turn — find out why and fix the machinery.',
    done:
      'Three root causes fixed: queued repairs are now admitted through the monitor\u2019s own guarded transition (they previously died on a lease that is empty by construction); a stale result from an earlier run can no longer poison a new dispatch; and failures are recorded under their real error codes instead of one generic bucket.',
    verified:
      'Node suites 29/29, diagnostics 17/17, phase-worker 4/4, PARIS unit batch 69/69 (104/104 across 14 files in the wider family); typecheck 0 diagnostics on all three apps; merged as exactly 11 files, +552/\u221217.',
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

const INVICTA_FAQ_ITEMS = [
  {
    question: 'How does Invicta differ from Lovable or Bolt?',
    answer:
      'Tools like Lovable and Bolt build inside their own hosted sandbox, so your project lives on their platform. Invicta works inside accounts you own: you connect your own GitHub repository and Supabase project, and the agent crew plans, writes, and commits real code directly into them. There is no sandbox to migrate out of later — your code, database, and history stay in your accounts from the first commit, and you can export everything and leave at any time.',
  },
  {
    question: 'Who owns the code Invicta writes?',
    answer:
      'You do. Every job runs in your own connected GitHub repository and Supabase project, so the code, the data, and the commit history belong to you from the first commit — not to Elevate for Humanity and not to a hosted platform.',
  },
  {
    question: 'How much does Invicta cost for schools?',
    answer:
      'The Invicta Business plan is $120 per month and includes 700 credits pooled across your seats, so instructors and student cohorts draw from one shared balance. It is built for schools, workforce programs, and companies.',
  },
  {
    question: 'What does a standard job cost?',
    answer:
      'A standard job costs 2 credits. Every grant, purchase, and spend is written to your credit ledger, and your balance is the ledger — you can inspect exactly what each job cost at any time.',
  },
  {
    question: 'Is there a free trial?',
    answer:
      'Yes. The free trial runs 14 days and includes 25 trial credits, and no card is required to look around. When the trial ends, studio access stops unless you hold a paid subscription.',
  },
] as const;

export default async function InvictaPage() {
  const [plans, packs] = await Promise.all([loadPlans(), loadCreditPacks()]);

  const publisherOrganization = {
    '@type': 'Organization',
    '@id': 'https://www.elevateforhumanity.org/#organization',
    name: 'Elevate for Humanity',
    url: 'https://www.elevateforhumanity.org',
    email: 'support@elevateforhumanity.org',
    address: {
      '@type': 'PostalAddress',
      streetAddress: '120 E Market St, Suite 930',
      addressLocality: 'Indianapolis',
      addressRegion: 'IN',
      postalCode: '46204',
      addressCountry: 'US',
    },
  };

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    '@id': 'https://www.elevateforhumanity.org/apps/invicta#software',
    name: 'Invicta',
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'Web',
    url: 'https://www.elevateforhumanity.org/apps/invicta',
    installUrl: 'https://joininvicta.com',
    downloadUrl: 'https://joininvicta.com',
    sameAs: ['https://joininvicta.com', 'https://www.facebook.com/joininvicta'],
    creator: publisherOrganization,
    publisher: publisherOrganization,
    description:
      'Autonomous coding studio by Elevate for Humanity. The PARIS agent team builds, repairs and ships software work inside your own connected accounts, recorded in an inspectable run ledger.',
    offers: plans.map((plan) => ({
      '@type': 'Offer',
      price: String(plan.priceMonthly),
      priceCurrency: 'USD',
      category: `${plan.name} monthly subscription`,
    })),
  };

  const faqJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: INVICTA_FAQ_ITEMS.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.answer,
      },
    })),
  };

  return (
    <main className="min-h-screen bg-white text-slate-950">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }} />

      {/* Launch motion — transform/opacity only (the owner's
          performance rule). Entrance: phoenix, headline, subline, film,
          and CTAs stage in. Below the fold, .invicta-reveal sections
          reveal on scroll via InvictaReveal. prefers-reduced-motion
          disables all of it. */}
      <style>{`
        @keyframes invicta-enter {
          from { opacity: 0; transform: translateY(18px) scale(0.985); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes invicta-film-in {
          from { opacity: 0; transform: translateY(28px) scale(0.965); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        .invicta-enter {
          opacity: 0;
          animation: invicta-enter 0.7s cubic-bezier(0.22, 0.8, 0.3, 1) forwards;
        }
        .invicta-film {
          opacity: 0;
          animation: invicta-film-in 0.9s cubic-bezier(0.22, 0.8, 0.3, 1) forwards;
        }
        .invicta-reveal {
          opacity: 0;
          transform: translateY(22px);
          transition:
            opacity 0.7s cubic-bezier(0.22, 0.8, 0.3, 1),
            transform 0.7s cubic-bezier(0.22, 0.8, 0.3, 1);
        }
        .invicta-reveal[data-revealed='true'] {
          opacity: 1;
          transform: translateY(0);
        }
        @media (prefers-reduced-motion: reduce) {
          .invicta-enter,
          .invicta-film {
            animation: none;
            opacity: 1;
          }
          .invicta-reveal {
            opacity: 1;
            transform: none;
            transition: none;
          }
        }
      `}</style>

      {/* Product-launch opener — the commercial leads the page (owner
          directive, Dec 25, 2026: the commercial is the opening, not a
          section below the hero). Poster-first with preload="none", so
          the video's bytes never block first paint; playback starts on
          the visitor's tap. */}
      <section className="relative overflow-hidden border-b border-amber-100 bg-gradient-to-b from-amber-50 via-white to-white px-4 pb-16 pt-10 sm:pt-14">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[420px] bg-[radial-gradient(ellipse_at_top,rgba(245,158,11,0.16),transparent_65%)]"
        />
        <div className="relative mx-auto max-w-4xl text-center">
          {/* The commercial IS the opener — it sits where the logo sat
              (owner directive, Dec 25, 2026). Its poster is the
              commercial's own phoenix-reveal frame, portrait like the
              film: the square wordmark poster it replaced was cropped
              by the 9:16 frame, cutting the phoenix's wings. */}
          <figure
            className="invicta-film mx-auto w-full max-w-[400px]"
            style={{ animationDelay: '0ms' }}
          >
            <video
              className="aspect-[9/16] w-full rounded-3xl bg-black shadow-2xl shadow-amber-500/20 ring-1 ring-amber-500/40"
              controls
              playsInline
              preload="none"
              poster="/images/invicta/invicta-commercial-poster.jpg"
            >
              <source src="/videos/invicta-commercial.mp4" type="video/mp4" />
            </video>
            <figcaption className="mt-4 text-center text-base font-semibold leading-7 text-slate-700">
              The strong autonomous AI that actually gets the work done the first time.
            </figcaption>
          </figure>
          <p
            className="invicta-enter mt-10 text-sm font-black uppercase tracking-widest text-amber-700"
            style={{ animationDelay: '120ms' }}
          >
            Invicta by Elevate for Humanity
          </p>
          <h1
            className="invicta-enter mx-auto mt-4 max-w-3xl text-4xl font-black tracking-tight text-slate-950 sm:text-5xl lg:text-6xl"
            style={{ animationDelay: '240ms' }}
          >
            An autonomous coding studio that builds and repairs software in your own accounts
          </h1>
          <p
            className="invicta-enter mx-auto mt-5 max-w-2xl text-base font-medium leading-7 text-slate-700 sm:text-lg"
            style={{ animationDelay: '360ms' }}
          >
            Direct a job in plain words. PARIS — with ELLIE, LIZZY, and ZORA — builds it,
            repairs it at the root, verifies it, and ships it inside your own accounts, on a
            run ledger you can inspect.
          </p>
          <div
            className="invicta-enter mt-10 flex flex-wrap justify-center gap-3"
            style={{ animationDelay: '620ms' }}
          >
            <Link
              href="/apps/invicta/start-trial"
              className="rounded-xl bg-amber-500 px-6 py-3 font-black text-slate-950 hover:bg-amber-400"
            >
              Start free trial
            </Link>
            <InvictaInstallButton />
            <Link
              href="/apps/invicta/studio"
              className="rounded-xl border-2 border-amber-500/70 bg-white px-6 py-3 font-bold text-amber-700 hover:bg-amber-50"
            >
              Open the Invicta app
            </Link>
            <Link
              href="#plans"
              className="rounded-xl border-2 border-slate-300 bg-white px-6 py-3 font-black text-slate-950 hover:bg-slate-50"
            >
              See plans
            </Link>
          </div>
          <p
            className="invicta-enter mt-5 text-sm font-semibold text-slate-500"
            style={{ animationDelay: '740ms' }}
          >
            {INVICTA_TRIAL.days}-day free trial · {INVICTA_TRIAL.credits} trial credits included ·
            works in your own GitHub and Supabase · no charge to start or end a trial
          </p>
        </div>
      </section>

      {/* What Invicta does — the descriptive copy that led the page
          before the launch opener, kept in full. */}
      <section className="border-b border-slate-200 px-4 py-14">
        <InvictaReveal>
          <div className="mx-auto grid max-w-6xl items-center gap-10 lg:grid-cols-[1fr_380px]">
            <div>
              <h2 className="text-3xl font-black text-slate-950">What Invicta does</h2>
              <p className="mt-4 max-w-2xl text-base font-medium leading-7 text-slate-700 sm:text-lg">
                You direct a job in plain words — a build, a change, or a repair. The agent team —
                PARIS, with ELLIE, LIZZY, and ZORA — plans it, writes the code, checks it, and ships
                it inside your own GitHub repository and your own Supabase project. A repair means
                the root cause fixed, not the symptom patched over, and work is verified before it
                is called done. Every job is recorded in a run ledger you can inspect. The work
                below is that record.
              </p>
            </div>
            <div className="mx-auto w-full max-w-[380px]">
              <Image
                src="/images/invicta/invicta-logo-full.jpg"
                alt="Invicta — the golden phoenix above the name Invicta written in flames"
                width={1024}
                height={1024}
                className="w-full rounded-3xl shadow-2xl shadow-amber-500/10 ring-1 ring-amber-500/40"
              />
            </div>
          </div>
        </InvictaReveal>
      </section>

      {/* Demo — a recorded run, split-screen */}
      <section className="border-b border-slate-200 bg-slate-50 px-4 py-14">
        <InvictaReveal>
        <div className="mx-auto max-w-6xl">
          <p className="text-sm font-black uppercase tracking-widest text-amber-700">The demo</p>
          <h2 className="mt-2 text-3xl font-black text-slate-950">Watch a recorded run</h2>
          <p className="mt-3 max-w-3xl leading-7 text-slate-700">
            Left: the person asking — plain words, zero code. Right: the team coding it, in the
            same live view you watch in the app while your own jobs run. This is a real repair
            job, recorded on December 24, 2026, and replayed here.
          </p>
          <div className="mt-8">
            <InvictaRunDemo />
          </div>
        </div>
        </InvictaReveal>
      </section>

      {/* Real work — documented jobs, quoted from their own records */}
      <section className="border-b border-slate-200 px-4 py-14">
        <InvictaReveal>
        <div className="mx-auto max-w-6xl">
          <h2 className="text-3xl font-black text-slate-950">Real work, recorded</h2>
          <p className="mt-3 max-w-3xl leading-7 text-slate-700">
            Every job below was completed by the agent team on Elevate for Humanity&apos;s own
            production platform — the platform Invicta runs on — and documented end to end: what
            was asked, what was done, and the verified result. These are our own jobs, not
            customer jobs; Invicta&apos;s first customer jobs will be recorded the same way, in
            the customer&apos;s own ledger. Two rules govern the work: a repair fixes the root
            cause, not the symptom; and nothing is called done until it is verified.
          </p>
          <div className="mt-8 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {realWork.map((job) => (
              <article
                key={job.title}
                className="flex flex-col rounded-2xl border border-slate-300 bg-white p-6 shadow-sm"
              >
                <h3 className="text-lg font-black leading-snug text-slate-950">{job.title}</h3>
                <p className="mt-4 text-xs font-black uppercase tracking-wide text-amber-700">Asked</p>
                <p className="mt-1 text-sm font-medium leading-6 text-slate-700">{job.asked}</p>
                <p className="mt-4 text-xs font-black uppercase tracking-wide text-amber-700">Done</p>
                <p className="mt-1 text-sm font-medium leading-6 text-slate-700">{job.done}</p>
                <p className="mt-4 text-xs font-black uppercase tracking-wide text-amber-700">Verified</p>
                <p className="mt-1 text-sm font-medium leading-6 text-slate-700">{job.verified}</p>
              </article>
            ))}
          </div>
        </div>
        </InvictaReveal>
      </section>

      {/* Isolation promise */}
      <section className="border-b border-slate-200 bg-amber-50/60 px-4 py-14">
        <InvictaReveal>
        <div className="mx-auto max-w-6xl">
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-8 w-8 text-amber-600" />
            <h2 className="text-3xl font-black text-slate-950">Your code stays yours — in your accounts</h2>
          </div>
          <p className="mt-4 max-w-3xl leading-7 text-slate-700">
            Every Invicta customer gets <strong>their own GitHub repository</strong> and{' '}
            <strong>their own Supabase project</strong>, created in the customer&apos;s own
            connected accounts. Work happens inside your accounts and workspaces, through the
            connections and permissions you grant. No customer code or data lives in
            Elevate&apos;s systems.
          </p>
          <div className="mt-8 grid gap-6 md:grid-cols-3">
            <article className="rounded-2xl border border-slate-300 bg-white p-6 shadow-sm">
              <GitBranch className="h-7 w-7 text-amber-600" />
              <h3 className="mt-4 text-lg font-black text-slate-950">Your repository</h3>
              <p className="mt-2 text-sm leading-6 text-slate-700">
                Invicta builds in a GitHub repository that belongs to you, under your GitHub
                account. What Invicta produces inside your connected accounts belongs to you.
              </p>
            </article>
            <article className="rounded-2xl border border-slate-300 bg-white p-6 shadow-sm">
              <KeyRound className="h-7 w-7 text-amber-600" />
              <h3 className="mt-4 text-lg font-black text-slate-950">Your Supabase project</h3>
              <p className="mt-2 text-sm leading-6 text-slate-700">
                Your data lives in your own Supabase project. You may disconnect a connected
                account at any time; disconnecting stops future work through that connection.
              </p>
            </article>
            <article className="rounded-2xl border border-slate-300 bg-white p-6 shadow-sm">
              <Eye className="h-7 w-7 text-amber-600" />
              <h3 className="mt-4 text-lg font-black text-slate-950">Elevate is the CRM only</h3>
              <p className="mt-2 text-sm leading-6 text-slate-700">
                The Elevate platform keeps the business record — your subscription, trial,
                credits, billing, and run ledger. Your code and your data are not stored here.
              </p>
            </article>
          </div>
        </div>
        </InvictaReveal>
      </section>

      {/* Agent team */}
      <section className="px-4 py-16">
        <InvictaReveal>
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
        </InvictaReveal>
      </section>

      {/* How it works */}
      <section className="border-y border-slate-200 bg-slate-50 px-4 py-14">
        <InvictaReveal>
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
        </InvictaReveal>
      </section>

      {/* Onboarding / auto-provisioning */}
      <section className="px-4 py-14">
        <InvictaReveal>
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
        </InvictaReveal>
      </section>

      {/* Run ledger promise */}
      <section className="border-y border-slate-200 bg-amber-50 px-4 py-14">
        <InvictaReveal>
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
        </InvictaReveal>
      </section>

      {/* Plans */}
      <section id="plans" className="px-4 py-16">
        <InvictaReveal>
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
        </InvictaReveal>
      </section>

      {/* Credit packs */}
      <InvictaReveal>
        <InvictaCreditPacksSection packs={packs} />
      </InvictaReveal>

      {/* Credit lockdown */}
      <section className="px-4 py-14">
        <InvictaReveal>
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
        </InvictaReveal>
      </section>

      {/* Get the app — the install path. Invicta installs as a PWA
          today (the same build the Google Play listing wraps); the
          walk of Dec 25, 2026 found no download path on this page at
          all, so the commercial's Download call to action led
          nowhere. */}
      <section id="get-the-app" className="border-t border-slate-200 bg-gradient-to-b from-white to-amber-50 px-4 py-14">
        <InvictaReveal>
          <div className="mx-auto max-w-3xl text-center">
            <h2 className="text-3xl font-black text-slate-950">Get the app</h2>
            <p className="mx-auto mt-3 max-w-2xl leading-7 text-slate-700">
              Invicta installs on your phone or computer as an app — no app-store wait.
              On Android and desktop Chrome, use the Download button and accept the
              install prompt. On iPhone or iPad, open this page in Safari, tap Share,
              then “Add to Home Screen.” Signed in once, the app opens straight into
              your studio.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <InvictaInstallButton className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-6 py-3 font-black text-slate-950 hover:bg-amber-400" />
              <Link
                href="/apps/invicta/studio"
                className="inline-flex items-center gap-2 rounded-xl border-2 border-amber-500/70 bg-white px-6 py-3 font-bold text-amber-700 hover:bg-amber-50"
              >
                Open the Invicta app <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </InvictaReveal>
      </section>

      {/* Frequently asked questions — the visible answers mirror the
          FAQPage JSON-LD emitted in the page head area above. */}
      <section className="border-t border-slate-200 px-4 py-14">
        <InvictaReveal>
          <div className="mx-auto max-w-3xl">
            <h2 className="text-3xl font-black text-slate-950">Frequently asked questions</h2>
            <div className="mt-8 space-y-8">
              {INVICTA_FAQ_ITEMS.map((item) => (
                <div key={item.question}>
                  <h3 className="text-lg font-bold text-slate-950">{item.question}</h3>
                  <p className="mt-2 leading-7 text-slate-700">{item.answer}</p>
                </div>
              ))}
            </div>
          </div>
        </InvictaReveal>
      </section>

      {/* Legal / closing CTA */}
      <section className="border-t border-slate-200 bg-slate-50 px-4 py-14 text-center">
        <InvictaReveal>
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
        </InvictaReveal>
      </section>
    </main>
  );
}
