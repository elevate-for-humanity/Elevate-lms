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
import { InvictaSimDemo } from '@/apps/marketing/components/invicta/InvictaSimDemo';
import { InvictaReveal } from '@/apps/marketing/components/invicta/InvictaReveal';
import { InvictaInstallButton } from '@/apps/marketing/components/invicta/InvictaInstallButton';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: { absolute: 'Invicta — AI Coding App & AI Assistant That Builds Real Software' },
  description:
    'Invicta is an AI coding app and AI assistant for anybody with something to build. Direct a job and the PARIS agent team — with ELLIE, LIZZY and ZORA — builds, repairs, and finishes it inside your own GitHub repository and Supabase project, with every job recorded in a run ledger you can inspect. Free 14-day trial; plans $20 / $60 / $120 a month. Sponsored by Elevate for Humanity.',
  keywords: [
    'AI coding app',
    'AI assistant',
    'AI coding assistant',
    'AI chat',
    'AI app builder',
    'AI website builder',
    'AI software builder',
    'autonomous coding agent',
    'AI coding agents',
    'build an app with AI',
    'Invicta app',
    'Invicta download',
    'joininvicta',
    'Invicta',
    'PARIS agent team',
  ],
  alternates: { canonical: 'https://www.elevateforhumanity.org/apps/invicta' },
  manifest: '/manifest-invicta-play.json',
  icons: {
    icon: [
      { url: '/icons/invicta/favicon-48.png', sizes: '48x48', type: 'image/png' },
      { url: '/icons/invicta/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/icons/invicta/favicon.ico', sizes: '16x16 32x32 48x48' },
    ],
    apple: [{ url: '/icons/invicta/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  openGraph: {
    title: 'Invicta — AI Coding App & AI Assistant That Builds Real Software',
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

const onboarding = [
  {
    title: 'Sign up now — subscribe or start the free trial today',
    desc: `Sign up now and start the free trial today — ${INVICTA_TRIAL.credits} build credits and ${INVICTA_TRIAL.workCredits} Browser work credits, in two separate purses, for up to ${INVICTA_TRIAL.days} days; whichever runs out first — the credits or the days — ends the trial. Or pick a plan below. Accepting the Invicta User Agreement is part of starting — your acceptance is recorded.`,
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
  {
    title: 'A lesson page section that never appeared',
    asked:
      'The \u201CChapter equipment exploration\u201D section on the HVAC lesson page never showed for learners. The acceptance test failed on all five browser engines — find the cause and fix it.',
    done:
      'Three suspected causes were ruled out with evidence; the root cause was composition — the section was mounted inside a panel the page hides. One file changed (+7/\u22121): the section now mounts directly under the lesson workspace.',
    verified:
      'The old layout reproduced the failure in the playback harness; the fixed layout passes at 1440px and 390px, with part selection working (\u201CSelected part: Air filter\u201D). Suites 14/14, 9/9, and 4/4; LMS typecheck 0 diagnostics.',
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
    question: 'When did Invicta launch?',
    answer:
      'Invicta launched on December 27, 2026, and it is live now. Sign up today — your free trial and plan start immediately.',
  },
  {
    question: 'How is Invicta different from other AI builders?',
    answer:
      'Invicta works inside accounts you own: you connect your own GitHub repository and Supabase project, and the agent crew plans, writes, and commits real code directly into them. Your project never lives in a hosted sandbox on someone else\u2019s platform, so there is nothing to migrate out of later — your code, database, and history stay in your accounts from the first commit. Invicta works in the GitHub repository and Supabase project you connect — your workspace is provisioned in your own accounts, and completed work is staged on your own branch in your own repository, for your review.',
  },
  {
    question: 'Who owns the code Invicta writes?',
    answer:
      'You do. Every job runs in your own connected GitHub repository and Supabase project, so the code, the data, and the commit history belong to you from the first commit — not to Elevate for Humanity and not to a hosted platform.',
  },
  {
    question: 'What is the Invicta Business plan?',
    answer:
      'Invicta Business is $120 per month and includes 700 credits pooled across your seats, so a whole team draws from one shared balance. It is built for teams, studios, schools, and companies of every kind.',
  },
  {
    question: 'What does a standard job cost?',
    answer:
      'A standard job costs 2 credits. Every grant, purchase, and spend is written to your credit ledger, and your balance is the ledger — you can inspect exactly what each job cost at any time.',
  },
  {
    question: 'Is there a free trial?',
    answer:
      'Yes. Invicta is live — sign up now and your free trial — 20 build credits and 5 Browser work credits, in two separate purses, for up to 14 days, no card required to look around — starts today. Whichever runs out first — the credits or the 14 days — ends the trial. When the trial ends, studio access stops unless you hold a paid subscription or a positive balance of purchased credits — with purchased credits you keep working pay-as-you-go until the balance reaches zero, and you can add credits at any time to keep going without a plan.',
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
      'Invicta is an AI coding app and AI assistant for anybody: the PARIS agent team builds, repairs, and finishes software inside your own connected GitHub and Supabase accounts, recorded in an inspectable run ledger. Sponsored by Elevate for Humanity.',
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

      {/* Launch banner — owner directive, Dec 27, 2026: Invicta launched
          today; sign-ups start their free trial immediately. */}
      <div className="bg-amber-500 px-4 py-3 text-center">
        <p className="text-sm font-black text-slate-950 sm:text-base">
          Invicta is live — launched December 27, 2026. Sign up now and your free trial
          starts today.
        </p>
      </div>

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
          the visitor's tap. The composition is full scale (owner
          directive, Dec 31, 2026): the film stands at its full 400px
          beside the headline and the Start now action, so the showing
          is big AND the action sits with it in the first viewport —
          the film is never shrunk to make room for the button. On
          narrow screens the text column leads and the film follows at
          full width. */}
      <section className="relative overflow-hidden border-b border-amber-100 bg-gradient-to-b from-amber-50 via-white to-white px-4 pb-16 pt-8 sm:pt-10">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[420px] bg-[radial-gradient(ellipse_at_top,rgba(245,158,11,0.16),transparent_65%)]"
        />
        <div className="relative mx-auto grid max-w-6xl items-center gap-10 text-center lg:grid-cols-[400px_1fr] lg:text-left">
          {/* The commercial IS the opener (owner directive, Dec 25,
              2026). Its poster is the film's own first frame (owner
              directive, Dec 26, 2026): no logo card in front of the
              video — the first thing a visitor sees is the first
              screen of the film itself. */}
          <figure
            className="invicta-film order-2 mx-auto w-full max-w-[400px] lg:order-1"
            style={{ animationDelay: '0ms' }}
          >
            <video
              className="aspect-[9/16] w-full rounded-3xl bg-black shadow-2xl shadow-amber-500/20 ring-1 ring-amber-500/40"
              controls
              playsInline
              preload="none"
              poster="/images/invicta/invicta-commercial-first-frame.jpg"
            >
              <source src="/videos/invicta-commercial.mp4" type="video/mp4" />
            </video>
            <figcaption className="mt-4 text-center text-base font-semibold leading-7 text-slate-700">
              The strong autonomous AI that actually gets the work done the first time.
            </figcaption>
          </figure>
          <div className="order-1 lg:order-2">
            <p
              className="invicta-enter text-sm font-black uppercase tracking-widest text-amber-700"
              style={{ animationDelay: '120ms' }}
            >
              Invicta by Elevate for Humanity
            </p>
            <h1
              className="invicta-enter mx-auto mt-4 max-w-3xl text-4xl font-black tracking-tight text-slate-950 sm:text-5xl lg:mx-0 lg:text-6xl"
              style={{ animationDelay: '240ms' }}
            >
              The autonomous AI coding app that builds and repairs software in your own accounts
            </h1>
            <p
              className="invicta-enter mx-auto mt-5 max-w-2xl text-base font-medium leading-7 text-slate-700 sm:text-lg lg:mx-0"
              style={{ animationDelay: '360ms' }}
            >
              You direct a job in plain words. PARIS,
              with ELLIE, LIZZY, and ZORA, will build it, repair it at the root, verify it,
              and ship it inside your own accounts, on a run ledger you can inspect.
            </p>
            <div
              className="invicta-enter mt-8 flex flex-wrap justify-center gap-3 lg:justify-start"
              style={{ animationDelay: '60ms' }}
            >
              <Link
                href="/apps/invicta/start-trial"
                className="rounded-xl bg-amber-500 px-6 py-3 font-black text-slate-950 hover:bg-amber-400"
              >
                Start now
              </Link>
            </div>
            <div
              className="invicta-enter mt-6 flex flex-wrap justify-center gap-3 lg:justify-start"
              style={{ animationDelay: '620ms' }}
            >
              <Link
                href="/apps/invicta/start-trial"
                className="rounded-xl bg-amber-500 px-6 py-3 font-black text-slate-950 hover:bg-amber-400"
              >
                Sign up now — start your free trial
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
              Sign-ups open now · your free trial — {INVICTA_TRIAL.credits} build credits and
              {INVICTA_TRIAL.workCredits} Browser work credits, for up to {INVICTA_TRIAL.days} days, whichever runs out first — starts today · no card required
            </p>
          </div>
        </div>
      </section>

      {/* Try it out for free — the hands-on split-screen replay
          (owner acceptance test, Dec 27, 2026): the visitor picks a
          sample task and drives the replay — left, the repo and the
          code changing in the editor; right, the plan, the agents,
          the terminal, and the tests, finishing in a reviewable
          result. The chosen task carries into the trial via
          trial_job. The recorded-run demo below stays as proof. */}
      <section className="border-b border-amber-500/20 bg-black px-4 py-14">
        <InvictaReveal>
        <div className="mx-auto max-w-6xl">
          <p className="text-sm font-black uppercase tracking-widest text-amber-400">The hands-on replay</p>
          <h2 className="mt-2 text-3xl font-black text-white">Try it out for free</h2>
          <p className="mt-3 max-w-3xl leading-7 text-slate-300">
            Don’t just read about it — drive it. Pick a sample task and play the replay:
            the repo opens, code changes in the editor, the terminal runs, and the tests
            finish, all in front of you. Then start your own job in the free trial.
          </p>
          <div className="mt-8">
            <InvictaSimDemo />
          </div>
        </div>
        </InvictaReveal>
      </section>

      {/* Demo — directly under the film (owner directive, Dec 26, 2026:
          show it working before explaining it). A recorded run of a
          real repair job, replayed in the app's own live view. */}
      <section className="border-b border-slate-200 bg-slate-950 px-4 py-14">
        <InvictaReveal>
        <div className="mx-auto max-w-6xl">
          <p className="text-sm font-black uppercase tracking-widest text-amber-400">The demo</p>
          <h2 className="mt-2 text-3xl font-black text-white">Watch it work</h2>
          <p className="mt-3 max-w-3xl leading-7 text-slate-300">
            A real repair job, recorded December 24, 2026. Left: the person asking, in plain
            words. Right: the team coding it — the same live view you watch while your own
            jobs run.
          </p>
          <div className="mt-8">
            <InvictaRunDemo />
          </div>
        </div>
        </InvictaReveal>
      </section>

      {/* What it does — three steps, no essay (owner directive,
          Dec 26, 2026: the page was text-heavy and confusing). */}
      <section className="border-b border-slate-200 px-4 py-14">
        <InvictaReveal>
        <div className="mx-auto max-w-6xl">
          <h2 className="text-3xl font-black text-slate-950">What Invicta does</h2>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            <div className="rounded-3xl border border-slate-200 bg-white p-7 shadow-sm">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-500 text-lg font-black text-slate-950">1</div>
              <h3 className="mt-4 text-xl font-black text-slate-950">You direct the job</h3>
              <p className="mt-2 font-medium leading-7 text-slate-700">
                A build, a repair, a change — described in plain words, in the app. No code
                from you, ever.
              </p>
            </div>
            <div className="rounded-3xl border border-slate-200 bg-white p-7 shadow-sm">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-500 text-lg font-black text-slate-950">2</div>
              <h3 className="mt-4 text-xl font-black text-slate-950">The team builds it</h3>
              <p className="mt-2 font-medium leading-7 text-slate-700">
                PARIS, ELLIE, LIZZY, and ZORA plan it, write the code, fix the root cause, and
                ship it — inside your own GitHub and Supabase.
              </p>
            </div>
            <div className="rounded-3xl border border-slate-200 bg-white p-7 shadow-sm">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-500 text-lg font-black text-slate-950">3</div>
              <h3 className="mt-4 text-xl font-black text-slate-950">You see the proof</h3>
              <p className="mt-2 font-medium leading-7 text-slate-700">
                Watch it live while it runs. Every job lands in a run ledger you can inspect —
                nothing is called done until it is verified.
              </p>
            </div>
          </div>
        </div>
        </InvictaReveal>
      </section>

      {/* The team — faces, not paragraphs. */}
      <section className="border-b border-slate-200 bg-slate-50 px-4 py-14">
        <InvictaReveal>
        <div className="mx-auto max-w-6xl">
          <div className="flex items-center gap-3">
            <Bot className="h-8 w-8 text-amber-700" />
            <h2 className="text-3xl font-black text-slate-950">The team</h2>
          </div>
          <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            <article className="overflow-hidden rounded-3xl border border-slate-200 bg-black shadow-sm">
              <Image src="/images/invicta/phoenix-mark.webp" alt="PARIS — the Invicta phoenix" width={640} height={640} sizes="(max-width: 639px) 100vw, (max-width: 1023px) 50vw, 288px" className="aspect-square w-full object-contain" />
              <div className="p-5">
                <h3 className="text-xl font-black text-white">PARIS</h3>
                <p className="mt-1 text-sm font-bold uppercase tracking-wide text-amber-400">Engineering lead</p>
                <p className="mt-2 text-sm font-medium leading-6 text-slate-300">Leads every job — plans it, writes the code, ships it.</p>
              </div>
            </article>
            <article className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
              <Image src="/images/invicta/crew-ellie.jpg" alt="ELLIE — support" width={640} height={640} sizes="(max-width: 639px) 100vw, (max-width: 1023px) 50vw, 288px" className="aspect-square w-full object-cover" />
              <div className="p-5">
                <h3 className="text-xl font-black text-slate-950">ELLIE</h3>
                <p className="mt-1 text-sm font-bold uppercase tracking-wide text-amber-700">Support</p>
                <p className="mt-2 text-sm font-medium leading-6 text-slate-700">Keeps you oriented while work runs — status, questions, next steps.</p>
              </div>
            </article>
            <article className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
              <Image src="/images/invicta/crew-lizzy.jpg" alt="LIZZY — admin and media" width={640} height={640} sizes="(max-width: 639px) 100vw, (max-width: 1023px) 50vw, 288px" className="aspect-square w-full object-cover" />
              <div className="p-5">
                <h3 className="text-xl font-black text-slate-950">LIZZY</h3>
                <p className="mt-1 text-sm font-bold uppercase tracking-wide text-amber-700">Admin &amp; media</p>
                <p className="mt-2 text-sm font-medium leading-6 text-slate-700">Handles the admin and media work around a job.</p>
              </div>
            </article>
            <article className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
              <Image src="/images/invicta/crew-zora.jpg" alt="ZORA — QA and compliance" width={640} height={640} sizes="(max-width: 639px) 100vw, (max-width: 1023px) 50vw, 288px" className="aspect-square w-full object-cover" />
              <div className="p-5">
                <h3 className="text-xl font-black text-slate-950">ZORA</h3>
                <p className="mt-1 text-sm font-bold uppercase tracking-wide text-amber-700">QA &amp; compliance</p>
                <p className="mt-2 text-sm font-medium leading-6 text-slate-700">Checks the work before it is called done.</p>
              </div>
            </article>
          </div>
        </div>
        </InvictaReveal>
      </section>

      {/* Real work — the records stay complete, behind one tap, so the
          page reads as cards instead of a wall of text. */}
      <section className="border-b border-slate-200 px-4 py-14">
        <InvictaReveal>
        <div className="mx-auto max-w-6xl">
          <h2 className="text-3xl font-black text-slate-950">Real work, recorded</h2>
          <p className="mt-3 max-w-3xl leading-7 text-slate-700">
            Jobs the team completed on Elevate&apos;s own production platform — the platform
            Invicta runs on. Two rules govern every one: fix the root cause, and nothing is
            done until it is verified.
          </p>
          <div className="mt-8 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {realWork.map((job) => (
              <article
                key={job.title}
                className="flex flex-col rounded-3xl border border-slate-200 bg-white p-6 shadow-sm"
              >
                <h3 className="text-lg font-black leading-snug text-slate-950">{job.title}</h3>
                <p className="mt-4 text-xs font-black uppercase tracking-wide text-amber-700">Asked</p>
                <p className="mt-1 text-sm font-medium leading-6 text-slate-700">{job.asked}</p>
                <details className="mt-4">
                  <summary className="cursor-pointer text-sm font-black text-amber-700">What was done — and the proof</summary>
                  <p className="mt-3 text-xs font-black uppercase tracking-wide text-amber-700">Done</p>
                  <p className="mt-1 text-sm font-medium leading-6 text-slate-700">{job.done}</p>
                  <p className="mt-4 text-xs font-black uppercase tracking-wide text-amber-700">Verified</p>
                  <p className="mt-1 text-sm font-medium leading-6 text-slate-700">{job.verified}</p>
                </details>
              </article>
            ))}
          </div>
        </div>
        </InvictaReveal>
      </section>

      {/* Your code stays yours — three cards, one line of intro. */}
      <section className="border-b border-slate-200 bg-amber-50/60 px-4 py-14">
        <InvictaReveal>
        <div className="mx-auto max-w-6xl">
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-8 w-8 text-amber-600" />
            <h2 className="text-3xl font-black text-slate-950">Your code stays yours</h2>
          </div>
          <div className="mt-8 grid gap-6 md:grid-cols-3">
            <article className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
              <GitBranch className="h-7 w-7 text-amber-600" />
              <h3 className="mt-4 text-lg font-black text-slate-950">Your repository</h3>
              <p className="mt-2 text-sm leading-6 text-slate-700">
                Invicta builds in a GitHub repository that belongs to you. What it produces
                inside your accounts belongs to you.
              </p>
            </article>
            <article className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
              <KeyRound className="h-7 w-7 text-amber-600" />
              <h3 className="mt-4 text-lg font-black text-slate-950">Your database</h3>
              <p className="mt-2 text-sm leading-6 text-slate-700">
                Your data lives in your own Supabase project. Disconnect a connected account
                at any time — work through it stops.
              </p>
            </article>
            <article className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
              <Eye className="h-7 w-7 text-amber-600" />
              <h3 className="mt-4 text-lg font-black text-slate-950">Your ledger</h3>
              <p className="mt-2 text-sm leading-6 text-slate-700">
                Every job and every credit is recorded in a ledger you can inspect. Elevate
                keeps the business record only — never your code.
              </p>
            </article>
          </div>
        </div>
        </InvictaReveal>
      </section>

      {/* Getting started — one strip of four steps. */}
      <section className="border-b border-slate-200 px-4 py-14">
        <InvictaReveal>
        <div className="mx-auto max-w-6xl">
          <h2 className="text-3xl font-black text-slate-950">Getting started</h2>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {onboarding.map((step, index) => (
              <div key={step.title} className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-950 text-sm font-black text-white">{index + 1}</div>
                <div className="mt-3 font-black leading-snug text-slate-950">{step.title}</div>
                <p className="mt-2 text-sm font-medium leading-6 text-slate-700">{step.desc}</p>
              </div>
            ))}
          </div>
          <p className="mt-6 text-sm font-semibold text-slate-500">
            Every job is recorded in a run ledger you can inspect — see the{' '}
            <Link href={INVICTA_USER_AGREEMENT_URL} className="font-black text-amber-700 hover:underline">
              Invicta User Agreement
            </Link>{' '}
            and the{' '}
            <Link href={INVICTA_REFUND_POLICY_URL} className="font-black text-amber-700 hover:underline">
              Invicta Refund Policy
            </Link>
            .
          </p>
        </div>
        </InvictaReveal>
      </section>

      {/* Plans */}
      <section id="plans" className="px-4 py-16">
        <InvictaReveal>
        <div className="mx-auto max-w-6xl">
          <div className="mb-10 text-center">
            <span className="inline-flex items-center gap-2 rounded-full bg-amber-100 px-4 py-2 text-sm font-bold text-amber-900">
              Live now — launched December 27, 2026 · your trial starts today
            </span>
            <h2 className="mb-2 mt-4 text-3xl font-bold text-slate-900">Choose your Invicta plan</h2>
            <p className="mx-auto max-w-3xl text-slate-600">
              Launch pricing — plans bill monthly until canceled. Sign up now and accept
              the Invicta User Agreement below to subscribe or to start the free trial —
              your acceptance is recorded before any payment or trial starts.
            </p>
          </div>
          <InvictaPurchasePanel
            plans={plans}
            redirectPath="/apps/invicta"
            trialDays={INVICTA_TRIAL.days}
            trialCredits={INVICTA_TRIAL.credits}
            trialWorkCredits={INVICTA_TRIAL.workCredits}
          />
          <p className="mx-auto mt-10 flex max-w-3xl items-start gap-3 text-left font-medium leading-7 text-slate-700">
            <PauseCircle className="mt-1 h-6 w-6 flex-shrink-0 text-amber-700" />
            <span>
              <strong className="font-black text-slate-950">When credits run out, work pauses — nothing runs on empty.</strong>{' '}
              A standard job costs 2 credits. Top up any time with a credit pack; packs never
              expire while your account stays open.
            </span>
          </p>
        </div>
        </InvictaReveal>
      </section>

      {/* Credit packs */}
      <InvictaReveal>
        <InvictaCreditPacksSection packs={packs} />
      </InvictaReveal>

      {/* Get the app — the install path. */}
      <section id="get-the-app" className="border-t border-slate-200 bg-gradient-to-b from-white to-amber-50 px-4 py-14">
        <InvictaReveal>
          <div className="mx-auto max-w-3xl text-center">
            <h2 className="text-3xl font-black text-slate-950">Get the app</h2>
            <p className="mx-auto mt-3 max-w-2xl leading-7 text-slate-700">
              Invicta — the autonomous AI coding app — installs on your phone or computer as an app — no app-store wait.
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

      {/* FAQ — collapsed by default so the page stays visual; the
          answers still mirror the FAQPage JSON-LD above. */}
      <section className="border-t border-slate-200 px-4 py-14">
        <InvictaReveal>
          <div className="mx-auto max-w-3xl">
            <h2 className="text-3xl font-black text-slate-950">Frequently asked questions</h2>
            <div className="mt-8 space-y-3">
              {INVICTA_FAQ_ITEMS.map((item) => (
                <details key={item.question} className="rounded-2xl border border-slate-200 bg-white p-5">
                  <summary className="cursor-pointer text-base font-black text-slate-950">{item.question}</summary>
                  <p className="mt-3 leading-7 text-slate-700">{item.answer}</p>
                </details>
              ))}
            </div>
          </div>
        </InvictaReveal>
      </section>

      {/* Closing CTA */}
      <section className="border-t border-slate-200 bg-slate-950 px-4 py-16 text-center">
        <InvictaReveal>
        <h2 className="text-3xl font-black text-white">Sign up now — your free trial starts today</h2>
        <p className="mx-auto mt-3 max-w-2xl leading-7 text-slate-300">
          Invicta is live — launched December 27, 2026. Sign up now, and your free trial — {INVICTA_TRIAL.credits} build credits and {INVICTA_TRIAL.workCredits} Browser work credits, for up to {INVICTA_TRIAL.days} days — starts
          today; whichever runs out first, the credits or the days, ends the trial. When the trial ends, studio access stops unless you hold a paid subscription or a positive balance of purchased credits — and you can add credits at any time to keep working pay-as-you-go without a plan. Invicta purchases are covered by the{' '}
          <Link href={INVICTA_REFUND_POLICY_URL} className="font-semibold text-amber-400 underline">
            Invicta Refund Policy
          </Link>
          — if we fail it, you don’t pay for it — which is part of the{' '}
          <Link href={INVICTA_USER_AGREEMENT_URL} className="font-semibold text-amber-400 underline">
            Invicta User Agreement
          </Link>
          .
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link
            href="/apps/invicta/start-trial"
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-6 py-3 font-black text-slate-950 hover:bg-amber-400"
          >
            Sign up now — start your free trial <ArrowRight className="h-4 w-4" />
          </Link>
          <Link
            href="/apps/invicta/studio"
            className="inline-flex items-center gap-2 rounded-xl border-2 border-white/70 bg-transparent px-6 py-3 font-black text-white hover:bg-white/10"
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
