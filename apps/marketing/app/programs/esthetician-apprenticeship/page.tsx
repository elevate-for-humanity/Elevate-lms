import { Suspense } from 'react';
import { loadProgramForPage } from '@/lib/programs/load-program-page';

import { BeautyEnrollmentPromotion } from '@/components/promotions/BeautyEnrollmentPromotion';
import { normalizePublicProgram } from '@/data/programs';
import { ESTHETICIAN_APPRENTICESHIP } from '@/data/programs/esthetician-apprenticeship';
import Image from 'next/image';
import Link from 'next/link';
import { DOWNTOWN_TRAINING_ADDRESS, DOWNTOWN_TRAINING_PROGRAMS } from '@/lib/partners/downtown-training';
import ProgramDetailPage from '@/components/programs/ProgramDetailPage';
import HeroPicture from '@/components/marketing/HeroPicture';
import { getProgramHeroImage, getProgramImageAlt } from '@/lib/images/programImages';
import BeautyApprenticeshipAuthority, {
  buildBeautyProgramStructuredData,
} from '@/components/programs/beauty/BeautyApprenticeshipAuthority';
import JozannaIndustryInstructor from '@/components/programs/beauty/JozannaIndustryInstructor';
import HostShopPlacementGuide from '@/components/programs/beauty/HostShopPlacementGuide';
import ApprenticeshipExperienceGuide from '@/components/programs/beauty/ApprenticeshipExperienceGuide';
import heroBanners, { type HeroBannerConfig } from '@/content/heroBanners';

const estheticsHost = DOWNTOWN_TRAINING_PROGRAMS[1];

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const SAFE_HERO_COPY = {
  microLabel: 'DOL Registered • Competency Based',
  belowHeroHeadline: 'Esthetician Apprenticeship Pathway',
  belowHeroSubheadline:
    'Complete 20 verified Appendix A occupational competencies and 300 hours of related instruction through supervised host-site training.',
  trustIndicators: [
    '20 Appendix A competencies',
    '300 related-instruction hours',
    'RAPIDS occupation 2089CB',
  ],
  transcript:
    'Explore Elevate’s registered, competency-based Esthetician Apprenticeship. Complete 20 verified Appendix A occupational competencies and 300 hours of related instruction through supervised host-site practice.',
} as const;

export default async function EstheticianApprenticeshipPage() {
  // Supabase remains the publication authority. The exact published slug must
  // exist, but this dedicated route always renders the canonical apprenticeship
  // schema so it can never inherit the separate five-week esthetician program.
  await loadProgramForPage('esthetician-apprenticeship');
  // This dedicated public route has a governed static definition and must stay
  // available during a transient CMS/Supabase read failure.

  const normalizedProgram = normalizePublicProgram({
    ...ESTHETICIAN_APPRENTICESHIP,
    title: 'Esthetician Apprenticeship',
    subtitle:
      'DOL-registered, competency-based esthetician apprenticeship requiring 20 verified occupational competencies and 300 related-instruction hours, with supervised host-site training and licensing preparation.',
    durationWeeks: 0,
    hoursPerWeekMin: 25,
    hoursPerWeekMax: 25,
    hoursBreakdown: {
      onlineInstruction: 300,
      handsOnLab: 0,
      examPrep: 0,
      careerPlacement: 0,
    },
    schedule:
      'Competency-based progression through 20 Appendix A competencies, with 300 required related-instruction hours and supervised host-site practice.',
    fundingStatement:
      'Apprenticeship enrollment is self-pay only. Review the published tuition and payment terms.',
    fundingOptions: ['self_pay'],
    complianceAlignment: [
      {
        standard: 'U.S. Department of Labor Appendix A — Esthetician (RAPIDS 2089CB)',
        description:
          'Registered-program completion is competency-based: 20 verified competencies plus 300 related-instruction hours. State licensing requirements are tracked separately.',
      },
    ],
  });

  // Keep the public search-intent name explicit while retaining the canonical
  // normalizer's funding and federal-registration disclosure protections.
  const program = {
    ...normalizedProgram,
    title: 'Esthetician Apprenticeship Pathway',
    badge: 'Esthetics Pathway',
    badgeColor: 'blue' as const,
    metaTitle: 'Esthetician Apprenticeship Pathway | Elevate for Humanity',
    metaDescription:
      'Registered competency-based esthetician apprenticeship with 20 occupational competencies, 300 related-instruction hours, supervised host-site practice, and licensing preparation.',
  };

  const rawBanner = heroBanners['esthetician-apprenticeship'] ?? null;
  const safeBanner: HeroBannerConfig | null = rawBanner
    ? {
        ...rawBanner,
        microLabel: SAFE_HERO_COPY.microLabel,
        belowHeroHeadline: SAFE_HERO_COPY.belowHeroHeadline,
        belowHeroSubheadline: SAFE_HERO_COPY.belowHeroSubheadline,
        trustIndicators: [...SAFE_HERO_COPY.trustIndicators],
        transcript: SAFE_HERO_COPY.transcript,
      }
    : null;

  const structuredData = buildBeautyProgramStructuredData(program);
  const heroOverride = (
    <HeroPicture
      src={getProgramHeroImage('esthetician-apprenticeship')}
      alt={getProgramImageAlt('esthetician-apprenticeship')}
      imageFit="contain"
      analyticsName="esthetician-apprenticeship"
      transcript={SAFE_HERO_COPY.transcript}
    />
  );

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(structuredData).replace(/</g, '\\u003c'),
        }}
      />
      <ProgramDetailPage
        program={program}
        banner={safeBanner}
        heroOverride={heroOverride}
        afterHero={
          <BeautyEnrollmentPromotion
            compact
            programSlug="esthetician-apprenticeship"
            programLabel={program.title}
          />
        }
        visualContent={
          <Suspense fallback={<p role="status">Loading approved host shops…</p>}>
            <HostShopPlacementGuide programSlug="esthetician-apprenticeship" />
          </Suspense>
        }
        featuredContent={
          <>
            <ApprenticeshipExperienceGuide
              programTitle={program.title}
              applyHref={program.cta.applyHref}
            />
          </>
        }
      >
        <div className="space-y-10">
          <JozannaIndustryInstructor industry="esthetician" />
          <BeautyApprenticeshipAuthority program={program} />

          <section className="mx-auto grid max-w-6xl gap-6 px-4 py-10 md:grid-cols-2" aria-labelledby="downtown-host">
            <div className="relative aspect-[4/3] overflow-hidden rounded-2xl">
              <Image src={estheticsHost.image} alt={estheticsHost.alt} fill sizes="(max-width: 767px) 100vw, 50vw" className="object-cover" />
            </div>
            <div className="self-center">
              <h2 id="downtown-host" className="text-2xl font-black text-slate-950">Train with Mesmerized by Beauty</h2>
              <p className="mt-3 leading-7 text-slate-700">
                This approved Indianapolis Host Shop is listed for Esthetician and Nail Technician apprenticeships.
                The planned downtown training location is {DOWNTOWN_TRAINING_ADDRESS}. Placement and start dates are confirmed through the application.
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <Link href={program.cta.applyHref} className="inline-flex min-h-12 items-center rounded-xl bg-brand-red-700 px-5 font-bold text-white">Apply for esthetics</Link>
                <Link href={estheticsHost.href} className="inline-flex min-h-12 items-center rounded-xl border px-5 font-bold text-slate-900">See the downtown training site</Link>
              </div>
            </div>
          </section>

          <section className="border-y border-slate-200 bg-white px-4 py-12 sm:px-6 sm:py-16">
            <div className="mx-auto max-w-5xl rounded-3xl border border-emerald-200 bg-white p-6 shadow-sm sm:p-9">
              <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-800">
                For Indiana employers and Host Shops
              </p>
              <h2 className="mt-3 text-2xl font-black tracking-tight text-slate-950 sm:text-3xl">
                Build your workforce with apprenticeship support
              </h2>
              <p className="mt-4 text-base font-medium leading-7 text-slate-700">
                It is free to apply to join Elevate’s Host Shop network. Approved employers can grow
                service capacity by hiring and training apprentices, developing future licensed
                talent, and earning revenue from the apprentice’s supervised work in accordance with
                wage, licensing, supervision, and program requirements.
              </p>

              <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                <a
                  href="/partners/host-shop/apply?program=esthetician"
                  className="inline-flex min-h-12 items-center justify-center rounded-xl bg-emerald-700 px-6 py-3 font-black text-white hover:bg-emerald-800"
                >
                  Become a Host Shop — Free
                </a>
              </div>
            </div>
          </section>
        </div>
      </ProgramDetailPage>
    </>
  );
}

export async function generateMetadata() {
  return {
    title: 'Esthetician Apprenticeship Pathway | Elevate for Humanity',
    description:
      'Registered competency-based esthetician apprenticeship with 20 occupational competencies, 300 related-instruction hours, supervised host-site practice, and licensing preparation.',
    keywords: [
      'esthetician apprenticeship Indiana',
      'esthetics apprenticeship Indiana',
      'Indiana esthetician apprenticeship program',
      'esthetician apprenticeship Indianapolis',
      'spa apprenticeship Indiana',
      'Indiana esthetician license pathway',
      'competency based esthetician apprenticeship Indiana',
    ],
    alternates: {
      canonical: 'https://www.elevateforhumanity.org/programs/esthetician-apprenticeship',
    },
    openGraph: {
      title: 'Esthetician Apprenticeship Pathway',
      description:
        'Registered competency-based esthetician apprenticeship requiring 20 verified competencies and 300 related-instruction hours.',
      url: 'https://www.elevateforhumanity.org/programs/esthetician-apprenticeship',
      type: 'website',
      images: [
        {
          url: 'https://www.elevateforhumanity.org/images/pexels/esthetician.webp',
          alt: 'Esthetician apprentice completing supervised skincare training in Indiana',
        },
      ],
    },
  };
}
