import HostShopPlacementGuide from '@/components/programs/beauty/HostShopPlacementGuide';
import { ProgramIntroductionAudio } from '@/components/programs/NarratedProgramIntro';
import Image from 'next/image';
import { TUITION_CENTS } from '@/lib/barber/pricing';
import { getRegisteredProgramStandard } from '@/lib/apprenticeship/registered-program-contract';
import { getProgramHeroImage, getProgramImageAlt } from '@/lib/images/programImages';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  ArrowRight,
  Award,
  BookOpen,
  Building2,
  CircleDollarSign,
  Clock3,
  Scissors,
  Shield,
} from 'lucide-react';
import HeroVideo from '@/components/marketing/HeroVideo';
import BeautyTheoryDailyPolicy from '@/components/programs/beauty/BeautyTheoryDailyPolicy';
import ApprenticeshipExperienceGuide from '@/components/programs/beauty/ApprenticeshipExperienceGuide';
import PaymentPlanCalculator from '@/components/programs/PaymentPlanCalculator';
import BeautyApprenticeshipAuthority, {
  buildBeautyProgramStructuredData,
} from '@/components/programs/beauty/BeautyApprenticeshipAuthority';
import { loadProgramForPage } from '@/lib/programs/load-program-page';
import heroBanners from '@/content/heroBanners';

import { BeautyEnrollmentPromotion } from '@/components/promotions/BeautyEnrollmentPromotion';
import EngagementReelSection from '../EngagementReelSection';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

const BARBER_HERO_IMAGE = getProgramHeroImage('barber-apprenticeship');
const BARBER_STANDARD = getRegisteredProgramStandard('barber-apprenticeship')!.standard;
const BARBER_RTI_HOURS = BARBER_STANDARD.relatedInstructionHours;
const FLOW = [
  {
    icon: BookOpen,
    title: 'Learn the theory',
    body: 'Complete verified Related Technical Instruction alongside your hands-on training.',
  },
  {
    icon: Scissors,
    title: 'Train in a host shop',
    body: 'Build real barbering skills under approved supervision in the workplace.',
  },
  {
    icon: Clock3,
    title: 'Track progress',
    body: 'Document OJL, RTI, skills, attendance, and required apprenticeship milestones.',
  },
  {
    icon: Award,
    title: 'Prepare for licensing',
    body: 'Complete the pathway requirements tied to Indiana barber licensing preparation.',
  },
] as const;

const VISUAL_STORY = [
  {
    image: '/images/pages/barber-hands-on-bright.webp',
    alt: 'Licensed barber teaching an apprentice in a bright working barbershop',
    label: 'Related Technical Instruction',
    title: 'Learn the why behind the work.',
    body: 'Theory, sanitation, client safety, professional practice, and technical knowledge support what happens in the shop.',
  },
  {
    image: '/images/pages/barber-fade.webp',
    alt: 'Close view of clipper technique used for a clean, professional fade',
    label: 'Hands-on Barbering',
    title: 'Build skill through supervised practice.',
    body: 'Apprentices develop barbering skills through real practice, documented competencies, and structured supervision.',
  },

] as const;

export default async function BarberApprenticeshipPage() {
  const loaded = await loadProgramForPage('barber-apprenticeship');
  if (!loaded) return notFound();

  const program = loaded.program;
  const heroBanner = heroBanners['barber-apprenticeship'];
  const structuredData = buildBeautyProgramStructuredData({
    ...program,
    heroImage: BARBER_HERO_IMAGE,
  });

  return (
    <main className="min-h-screen bg-white text-slate-950">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(structuredData).replace(/</g, '\\u003c'),
        }}
      />

      <section
        data-scroll-narration
        data-narration="The registered barber apprenticeship connects required technical instruction, supervised Host Shop training, documented progress, and preparation for Indiana licensing requirements."
        className="border-b border-slate-200 bg-white px-4 py-9 sm:py-12"
      >
        <div className="mx-auto grid max-w-7xl gap-6 lg:grid-cols-2 lg:items-center">
          <div className="max-w-4xl">
            <p className="text-xs font-black uppercase tracking-[0.18em] text-brand-red-700 sm:text-sm">
              Registered Barber Apprenticeship
            </p>
            <h1 className="mt-3 text-3xl font-black leading-tight tracking-tight text-slate-950 sm:text-4xl lg:text-4xl">
              Learn the trade where the work happens.
            </h1>
            <p className="mt-4 max-w-3xl text-base font-medium leading-7 text-slate-700 sm:text-lg sm:leading-8">
              A competency-based barber apprenticeship combining verified technical instruction,
              supervised host-shop training, digital progress records, and Indiana licensing
              preparation.
            </p>
            <ProgramIntroductionAudio program={program} />
            <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <Link
                href={program.cta.applyHref}
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-red-600 px-7 py-3.5 text-sm font-black text-white hover:bg-brand-red-700"
              >
                Apply for Barber Apprenticeship <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/programs/barber-apprenticeship/host-shops"
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-blue-800 px-7 py-3.5 text-sm font-black text-white hover:bg-brand-blue-900"
              >
                Explore Host Shops <Building2 className="h-4 w-4" />
              </Link>
              <Link
                href="/partners/host-shop/apply"
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 border-brand-blue-700 bg-white px-7 py-3.5 text-sm font-black text-brand-blue-900 hover:bg-sky-50"
              >
                Become a Host Shop
              </Link>
            </div>
            <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm leading-6">
              <p className="font-black">
                {BARBER_STANDARD.competencyCount} verified competencies + {BARBER_RTI_HOURS} RTI
                hours · Self-pay only
              </p>
              <p>
                ${(TUITION_CENTS / 100).toLocaleString()} tuition. Start with a $600 deposit credited
                toward tuition, then pay the remaining balance through weekly invoices. Use the
                calculator below to choose a larger down payment and see your weekly payments.
                You may also choose to pay tuition in full.
              </p>
              <Link
                href="/contact?program=barber-apprenticeship&topic=enrollment"
                className="inline-flex min-h-11 items-center font-bold text-brand-blue-900 underline"
              >
                Ask a question (inquiry)
              </Link>
              <span aria-hidden="true"> · </span>
              <Link
                href="#barber-payment-heading"
                className="inline-flex min-h-11 items-center font-bold text-brand-blue-900 underline"
              >
                Compare payment choices
              </Link>
              <p className="text-xs">
                An inquiry asks questions. An application requests admission. Enrollment is
                confirmed after review, placement, and payment requirements.
              </p>
            </div>
          </div>
          <section
            className="order-first min-w-0 overflow-hidden rounded-2xl lg:order-last"
            data-scroll-narration
            data-narration={heroBanner.transcript}
            data-narration-rate="0.95"
            data-narration-style="instructor"
          >
            <HeroVideo
              videoSrcDesktop={heroBanner.videoSrcDesktop}
              videoSrcMobile={heroBanner.videoSrcMobile ?? heroBanner.videoSrcDesktop}
              posterImage={BARBER_HERO_IMAGE}
              posterAlt={getProgramImageAlt('barber-apprenticeship')}
              heightClassName="h-[clamp(240px,58vw,360px)] lg:h-[clamp(330px,35vw,470px)]"
              deferVideoMs={1200}
              transcript={heroBanner.transcript}
              narrateTranscript={false}
              showTranscriptControl={false}
              contentTheme="light"
              analyticsName="barber-apprenticeship"
              mediaFit="cover"
              overlayMode="none"
            />
          </section>
        </div>
      </section>

      <section className="border-b border-slate-200 bg-slate-50 px-4 py-8">
        <div className="mx-auto grid max-w-7xl gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Fact
            icon={Shield}
            label="On-the-job learning"
            value="Supervised practice and verified competencies"
          />
          <Fact icon={BookOpen} label="Required RTI" value={`${BARBER_RTI_HOURS} verified hours`} />
          <Fact icon={Scissors} label="Training setting" value="Approved host shop" />
          <Fact
            icon={CircleDollarSign}
            label="Self-pay tuition"
            value={program.selfPayCost || 'See program details'}
          />
        </div>
      </section>

      <section
        data-scroll-narration
        data-narration="Explore the barber Host Shop network. Approved shops provide the supervised work setting, while placement availability is confirmed during enrollment."
        id="host-shops"
        className="border-b border-slate-200 bg-sky-50 px-4 py-8 sm:py-10"
      >
        <div className="mx-auto max-w-7xl">
          <div className="mb-5 max-w-3xl">
            <p className="text-xs font-black uppercase tracking-[0.18em] text-brand-red-700 sm:text-sm">
              Host-shop network
            </p>
            <h2 className="mt-3 text-3xl font-black tracking-tight sm:text-4xl">
              Train where the work happens.
            </h2>
            <p className="mt-3 text-base leading-7 text-slate-700">
              Approved host shops provide the supervised work setting. Placement availability is
              verified during enrollment and is not implied by a public listing.
            </p>
          </div>
          <Link href="/programs/barber-apprenticeship/host-shops" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-blue-800 px-6 py-3 font-bold text-white hover:bg-brand-blue-900">
            Browse Barber Host Shops <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </section>

      <HostShopPlacementGuide programSlug="barber-apprenticeship" />

      <ApprenticeshipExperienceGuide
        programTitle={program.title}
        applyHref={program.cta.applyHref}
      />

      <section className="border-b border-slate-200 bg-white px-4 py-5">
        <div className="mx-auto max-w-7xl">
          <BeautyEnrollmentPromotion
            compact
            programSlug="barber-apprenticeship"
            programLabel="Barber Apprenticeship"
          />
        </div>
      </section>

      <section
        data-scroll-narration
        data-narration="Here is how the pathway works. Complete the theory, train under approved supervision, record your skills and hours, and prepare for the licensing requirements connected to the program."
        className="px-4 py-9 sm:py-18"
      >
        <div className="mx-auto max-w-7xl">
          <div className="grid gap-8 lg:grid-cols-[0.95fr_1.05fr] lg:items-center">
            <div className="relative aspect-[4/3] overflow-hidden rounded-3xl bg-slate-100 sm:aspect-[16/10] lg:aspect-auto lg:min-h-[360px]">
              <Image
                src="/images/pages/barber-hero-main.webp"
                alt="Barber apprentice practicing supervised haircutting and grooming skills"
                fill
                className="object-cover"
                sizes="(max-width: 1024px) 100vw, 48vw"
              />
            </div>
            <div>
              <p className="text-xs font-black uppercase tracking-[0.18em] text-brand-red-700 sm:text-sm">
                How it works
              </p>
              <h2 className="mt-3 text-3xl font-black tracking-tight sm:text-4xl">
                One pathway from training to documented progress.
              </h2>
              <p className="mt-4 text-base leading-7 text-slate-700 sm:text-lg sm:leading-8">
                {program.subtitle}
              </p>
              <div className="mt-7 grid gap-4 sm:grid-cols-2">
                {FLOW.map(({ icon: Icon, title, body }) => (
                  <article
                    key={title}
                    className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
                  >
                    <Icon className="h-6 w-6 text-brand-red-700" aria-hidden="true" />
                    <h3 className="mt-3 text-lg font-black text-slate-950">{title}</h3>
                    <p className="mt-2 text-sm leading-6 text-slate-700">{body}</p>
                  </article>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section
        data-scroll-narration
        data-narration="See how related instruction, hands-on barbering practice, and workplace learning work together throughout the apprenticeship."
        className="border-y border-slate-200 bg-slate-50 px-4 py-9 sm:py-18"
        aria-labelledby="barber-visual-story-heading"
      >
        <div className="mx-auto max-w-7xl">
          <div className="max-w-3xl">
            <p className="text-xs font-black uppercase tracking-[0.18em] text-brand-red-700 sm:text-sm">
              See the apprenticeship
            </p>
            <h2
              id="barber-visual-story-heading"
              className="mt-3 text-3xl font-black tracking-tight sm:text-4xl"
            >
              Theory, practice, and workplace learning belong together.
            </h2>
            <p className="mt-4 text-base leading-7 text-slate-700 sm:text-lg">
              More views of classroom instruction, hands-on barbering, and the host-shop experience.
            </p>
          </div>
          <div className="mt-5 grid gap-4 md:grid-cols-2">
            {VISUAL_STORY.map((item) => (
              <article
                key={item.title}
                className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm"
              >
                <div className="relative aspect-[4/3] overflow-hidden bg-slate-100">
                  <Image
                    src={item.image}
                    alt={item.alt}
                    fill
                    className="object-cover"
                    sizes="(max-width: 768px) 100vw, 50vw"
                    loading="lazy"
                  />
                </div>
                <div className="p-5 sm:p-6">
                  <p className="text-[11px] font-black uppercase tracking-[0.16em] text-brand-red-700">
                    {item.label}
                  </p>
                  <h3 className="mt-2 text-xl font-black leading-tight text-slate-950">
                    {item.title}
                  </h3>
                  <p className="mt-3 text-sm leading-6 text-slate-700">{item.body}</p>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section
        data-scroll-narration
        data-narration="Before checkout, review self-pay tuition and payment terms. Approval terms come from the selected provider, and Elevate can help explain the next step before you enroll."
        className="border-y border-orange-200 bg-orange-50 px-4 py-9 sm:py-18"
        aria-labelledby="barber-payment-heading"
      >
        <div className="mx-auto grid max-w-7xl gap-8 lg:grid-cols-[1fr_0.9fr] lg:items-center">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.18em] text-brand-red-700 sm:text-sm">
              Plan your payment
            </p>
            <h2
              id="barber-payment-heading"
              className="mt-3 text-3xl font-black tracking-tight text-slate-950 sm:text-4xl"
            >
              Understand your self-pay payment choices.
            </h2>
            <p className="mt-4 max-w-3xl text-base leading-7 text-slate-700 sm:text-lg">
              Buy Now, Pay Later lets an approved financing provider split tuition into smaller
              scheduled payments instead of one full payment. You can also estimate Elevate's
              installment plan before checkout. Approval, payment dates, and final terms depend on
              the option you choose.
            </p>
            <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              {/* The calculator is embedded on this page. This button used
                  to link to the auth-guarded payment-setup route, which
                  bounces a new visitor to sign-in (and a signed-in visitor
                  without a barber enrollment back to apply) instead of
                  showing the calculator. */}
              <Link
                href="#barber-payment-calculator"
                className="inline-flex min-h-12 items-center justify-center rounded-xl bg-brand-red-600 px-7 py-3.5 font-black text-white hover:bg-brand-red-700"
              >
                Open Payment Calculator
              </Link>
              <Link
                href="/programs/barber-apprenticeship/payment/bnpl"
                className="inline-flex min-h-12 items-center justify-center rounded-xl border-2 border-brand-blue-700 bg-white px-7 py-3.5 font-black text-brand-blue-900 hover:bg-sky-50"
              >
                See Monthly Payment Options
              </Link>
              <Link
                href={program.cta.applyHref}
                className="inline-flex min-h-12 items-center justify-center rounded-xl border-2 border-slate-400 bg-white px-7 py-3.5 font-black text-slate-950 hover:bg-slate-50"
              >
                Apply Before Checkout
              </Link>
            </div>
          </div>
          <div id="barber-payment-calculator" className="scroll-mt-24">
            <PaymentPlanCalculator programSlug="barber-apprenticeship" initialPricing={{ tuitionCents: TUITION_CENTS, programName: program.title }} />
          </div>
        </div>
      </section>

      <section className="border-y border-sky-200 bg-sky-50 px-4 py-9 text-slate-950">
        <div className="mx-auto max-w-7xl">
          <div className="max-w-3xl">
            <p className="text-xs font-black uppercase tracking-[0.18em] text-brand-red-700 sm:text-sm">
              Skills you build
            </p>
            <h2 className="mt-3 text-3xl font-black tracking-tight sm:text-4xl">
              Training that connects theory to the shop floor.
            </h2>
          </div>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {program.curriculum.map((module, index) => (
              <article
                key={module.title}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <p className="text-xs font-black uppercase tracking-widest text-brand-red-700">
                  Module {index + 1}
                </p>
                <h3 className="mt-2 text-xl font-black text-slate-950">{module.title}</h3>
                <ul className="mt-4 space-y-2 text-sm leading-6 text-slate-700">
                  {module.topics.slice(0, 4).map((topic) => (
                    <li key={topic}>• {topic}</li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </div>
      </section>

      <BeautyTheoryDailyPolicy programTitle="Barber Apprenticeship" />
      <BeautyApprenticeshipAuthority program={program} />

      <EngagementReelSection
        heading="Watch: that chair is a business"
        src="/videos/engagement/barber-apprenticeship-reel.mp4"
        poster="/images/engagement/barber-apprenticeship-reel.webp"
        title="Elevate for Humanity — Barber Apprenticeship reel"
        caption="That chair is a business. 💈 Barber Apprenticeship at Elevate for Humanity — train in a real host shop, learn from working barbers, and earn while you learn your way to a credential. Indianapolis. Start at www.elevateforhumanity.org Follow this page for training that opens doors. Would you let a student barber cut your hair with a master barber right there? Yes or no — tell us."
        hashtags="#Barbering #BarberLove #BarberTalk #ClipperCut #BarberApprenticeship #TradeSchool #IndianapolisIN #SkilledTrades #CareerTraining #ElevateForHumanity"
      />

      <section className="border-t border-sky-200 bg-white px-4 py-9 text-slate-950">
        <div className="mx-auto max-w-7xl">
          <div className="mx-auto max-w-4xl text-center">
            <h2 className="text-3xl font-black sm:text-4xl">
              Ready to start the barber apprenticeship?
            </h2>
            <p className="mx-auto mt-4 max-w-2xl text-base font-semibold leading-7 text-slate-700 sm:text-lg">
              Apply as an apprentice or start the host-shop process. Apprenticeship tuition is
              self-pay only. Host-shop placement is confirmed before training begins.
            </p>
            <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
              <Link
                href={program.cta.applyHref}
                className="rounded-xl bg-brand-red-600 px-8 py-4 font-black text-white hover:bg-brand-red-700"
              >
                Apply Now
              </Link>
              <Link
                href="/programs/barber-apprenticeship/host-shops"
                className="rounded-xl border-2 border-brand-blue-700 bg-white px-8 py-4 font-black text-brand-blue-900 hover:bg-sky-50"
              >
                Host a Barber Apprentice
              </Link>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}

function Fact({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Shield;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <Icon className="h-5 w-5 text-brand-red-700 sm:h-6 sm:w-6" />
      <div className="mt-3 text-[10px] font-black uppercase tracking-widest text-slate-500 sm:text-xs">
        {label}
      </div>
      <div className="mt-1 text-sm font-black leading-5 text-slate-950 sm:text-lg">{value}</div>
    </div>
  );
}

export async function generateMetadata() {
  return {
    title: 'Registered Barber Apprenticeship Program | Elevate for Humanity',
    description:
      'Indiana competency-based registered barber apprenticeship with 260 verified hours of Related Technical Instruction, supervised host-shop training, digital progress records, and Indiana licensing preparation.',
    keywords: [
      'barber apprenticeship Indiana',
      'registered barber apprenticeship',
      'Indiana barber apprenticeship program',
      'barber apprentice program Indianapolis',
      'earn while you learn barber',
      'host barbershop apprenticeship',
      'Indiana barber license apprenticeship',
    ],
    alternates: { canonical: 'https://www.elevateforhumanity.org/programs/barber-apprenticeship' },
    openGraph: {
      title: 'Registered Barber Apprenticeship Program',
      description:
        'Competency-based registered barber apprenticeship with verified RTI, supervised host-shop training, digital progress records, and Indiana licensing preparation.',
      url: 'https://www.elevateforhumanity.org/programs/barber-apprenticeship',
      type: 'website',
      images: [
        {
          url: BARBER_HERO_IMAGE,
          alt: 'Barber apprentice completing supervised hands-on training in Indiana',
        },
      ],
    },
  };
}

