import HvacTrainingShowcase, { HvacLabHero } from '@/components/programs/HvacTrainingShowcase';
import { loadProgramForPage } from '@/lib/programs/load-program-page';
import ProgramDetailPage from '@/components/programs/ProgramDetailPage';
import heroBanners from '@/content/heroBanners';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import EngagementReelSection from '../EngagementReelSection';

export const revalidate = 3600;

export default async function HvacTechnicianPage() {
  const loaded = await loadProgramForPage('hvac-technician');
  if (!loaded) return notFound();
  const p = loaded.program;
  const banner = heroBanners['hvac-technician'] ?? null;
  const heroBanner = banner?.primaryCta?.href?.includes('/apply')
    ? { ...banner, primaryCta: undefined }
    : banner;
  return (
    <>
      <ProgramDetailPage
        program={p}
        banner={heroBanner}
        heroOverride={<HvacLabHero />}
        visualContent={<HvacTrainingShowcase />}
      />
      <section aria-labelledby="hvac-syllabus" className="border-t border-slate-200 bg-white px-4 py-10">
        <div className="mx-auto max-w-6xl">
          <h2 id="hvac-syllabus" className="text-2xl font-black text-slate-950">HVAC curriculum and syllabus</h2>
          <p className="mt-2 text-slate-700">See what you’ll cover during the six-week training program.</p>
          <div className="mt-4 flex flex-wrap gap-x-6">
            <Link href="/programs/hvac-technician/curriculum" className="inline-flex min-h-11 items-center font-bold text-brand-blue-800 underline">
              Preview the curriculum
            </Link>
            <Link href="/docs/syllabi/hvac-technician.md" className="inline-flex min-h-11 items-center font-bold text-brand-blue-800 underline">
              Open the six-week syllabus
            </Link>
          </div>
        </div>
      </section>
      <section aria-labelledby="hvac-esco-bundle" className="border-t border-slate-200 bg-white px-4 py-10">
        <div className="mx-auto max-w-6xl">
          <p className="text-xs font-black uppercase tracking-[0.14em] text-red-700">
            Self-pay certification bundle
          </p>
          <h2 id="hvac-esco-bundle" className="mt-2 text-2xl font-black text-slate-950">
            Train and test in one place: the ESCO EPA 608 exam is included
          </h2>
          <p className="mt-2 max-w-3xl leading-7 text-slate-700">
            Elevate is a national ESCO test provider and proctors the EPA Section 608 exam
            in-house. The self-pay bundle pairs this course and its four practice exams with the
            official ESCO exam, proctored by Elevate — one price, no separate testing-center
            booking. Bundle price is the program&apos;s self-pay tuition: {p.selfPayCost}.
          </p>
          <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
            <Link href="/enroll/hvac-technician" className="inline-flex min-h-11 items-center font-bold text-brand-blue-800 underline">
              Enroll self-pay with the exam included
            </Link>
            <Link href="/store/courses/epa-608-certification-bundle" className="inline-flex min-h-11 items-center font-bold text-brand-blue-800 underline">
              See the bundle in the store
            </Link>
          </div>
          <p className="mt-4 max-w-3xl text-sm leading-6 text-slate-600">
            Enrolling through WorkOne, WIOA, the Workforce Ready Grant, or another agency? The
            bundle is not for you — funded students are never charged for training or testing;
            your exam is arranged through your funding path.
          </p>
        </div>
      </section>
      <EngagementReelSection
        heading="Watch: somebody trained for that call"
        src="/videos/engagement/hvac-training-reel.mp4"
        poster="/images/engagement/hvac-training-reel.webp"
        title="Elevate for Humanity — HVAC training reel"
        caption="2 a.m. Ten degrees. No heat. 🥶 Somebody trained for that call — and they trained at Elevate. HVAC training in Indianapolis with hands-on labs and EPA 608 testing in-house as a national ESCO test provider. Start at www.elevateforhumanity.org Follow this page for training that opens doors. Your heat dies at 2 a.m. — what's the first thing you do?"
        hashtags="#HVACService #HVACSchool #HeatingAndAir #HVACInstall #EPA608 #CareerTraining #Apprenticeship #IndianapolisIN #WorkforceDevelopment #ElevateForHumanity"
      />
      <section className="border-t border-slate-200 bg-slate-950 px-4 py-12 text-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.14em] text-cyan-300">
              For HVAC contractors
            </p>
            <h2 className="mt-2 text-3xl font-black">Need technicians or an OJT partnership?</h2>
            <p className="mt-2 max-w-2xl leading-7 text-slate-200">
              Review the verified training path, employer responsibilities, candidate process, and
              regional partnership options.
            </p>
          </div>
          <Link
            href="/employers/hvac-partners"
            className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-xl bg-white px-6 py-3 font-black text-slate-950"
          >
            HVAC Employer Network
          </Link>
        </div>
      </section>
    </>
  );
}

export async function generateMetadata() {
  const loaded = await loadProgramForPage('hvac-technician');
  if (!loaded) return { title: 'HVAC Technician' };
  const p = loaded.program;
  return {
    title: p.metaTitle ?? p.title ?? 'HVAC Technician',
    description: p.metaDescription ?? p.subtitle ?? '',
    alternates: { canonical: 'https://www.elevateforhumanity.org/programs/hvac-technician' },
  };
}
