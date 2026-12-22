import Image from 'next/image';
import { loadProgramForPage } from '@/lib/programs/load-program-page';
import ProgramDetailPage from '@/components/programs/ProgramDetailPage';
import heroBanners from '@/content/heroBanners';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import EngagementReelSection from '../EngagementReelSection';

export const revalidate = 3600;

export default async function CdlTrainingPage() {
  const loaded = await loadProgramForPage('cdl-training');
  if (!loaded) return notFound();
  const p = loaded.program;
  const banner = heroBanners['cdl-training'] ?? null;
  return (
    <>
      <ProgramDetailPage
        program={p}
        banner={banner}
        heroOverride={
          <section key="cdl-hero" className="relative overflow-hidden bg-sky-100">
            <Image
              src="/images/cdl-partner/road.jpg"
              alt="Commercial tractor-trailer on the open road"
              width={1900}
              height={1267}
              sizes="100vw"
              loading="eager"
              className="h-64 w-full object-cover sm:h-96 lg:h-[520px]"
            />
            <div className="mx-auto max-w-6xl px-5 py-8 sm:py-12">
              <p className="font-bold uppercase tracking-widest text-blue-800">
                Elevate for Humanity · Transportation
              </p>
              <p className="mt-3 text-4xl font-black text-slate-950 sm:text-6xl">
                Your next chapter starts behind the wheel.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <Link
                  href="/funding/workone-intake"
                  className="rounded-xl bg-amber-300 px-6 py-4 font-bold text-slate-950 hover:bg-amber-400"
                >
                  Schedule WorkOne intake
                </Link>
              </div>
            </div>
          </section>
        }
        visualContent={
          <section key="cdl-visual-content" className="bg-white px-5 py-10">
            <div className="mx-auto grid max-w-6xl gap-8 md:grid-cols-2 md:items-center">
              <Image
                src="/images/cdl-partner/training.jpg"
                alt="Commercial trucks representing the CDL training pathway"
                width={600}
                height={397}
                sizes="(max-width: 767px) calc(100vw - 40px), (max-width: 1152px) 50vw, 540px"
                className="aspect-[3/2] w-full rounded-3xl object-cover"
                loading="lazy"
              />
              <div>
                <h2 className="text-3xl font-black text-slate-950">
                  Train in Indianapolis. Plan your next move with Elevate.
                </h2>
                <p className="mt-4 leading-7 text-slate-700">
                  Hands-on Class A training takes place at our partner location: 5284 E 23rd St,
                  Indianapolis, IN 46218. Full-time and part-time options are available; admissions
                  confirms your start date, hours, and appointment before arrival.
                </p>
                <p className="mt-4 leading-7 text-slate-700">
                  Online Hazmat training is a separate offering. Ask Elevate admissions about
                  availability, prerequisites, and pricing. Job-placement assistance supports your
                  search; employment is not guaranteed.
                </p>
                <Link
                  href="/contact?program=cdl-training"
                  className="mt-5 inline-flex rounded-xl bg-amber-300 px-5 py-3 font-bold text-slate-950"
                >
                  Contact Elevate admissions
                </Link>
              </div>
            </div>
          </section>
        }
      />
      <EngagementReelSection
        heading="Watch: warehouse floor or truck keys?"
        src="/videos/engagement/cdl-training-reel.mp4"
        poster="/images/engagement/cdl-training-reel.webp"
        title="Elevate for Humanity — CDL training reel"
        caption="Same hours. Two different lives. 🚛 CDL training at Elevate for Humanity — real trucks, yard practice, and pre-trip inspections with instructors beside you. Indianapolis, the Crossroads of America. Start at www.elevateforhumanity.org Follow this page for training that opens doors. Warehouse job or truck keys — which are you picking, and why?"
        hashtags="#CDLTraining #TruckingJobs #SemiTruck #PreTrip #CDLSchool #IndianapolisIN #Apprenticeship #SkilledTrades #WorkforceDevelopment #ElevateForHumanity"
      />
      <section className="border-t border-slate-200 bg-slate-950 px-4 py-12 text-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.14em] text-cyan-300">
              For transportation employers
            </p>
            <h2 className="mt-2 text-3xl font-black">Need emerging commercial-driving talent?</h2>
            <p className="mt-2 max-w-2xl leading-7 text-slate-200">
              Review candidate preparation, potential roles, regional pages, and the employer
              partnership process.
            </p>
          </div>
          <Link
            href="/employers/talent-network/cdl"
            className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-xl bg-white px-6 py-3 font-black text-slate-950"
          >
            CDL Employer Network
          </Link>
        </div>
      </section>
    </>
  );
}

export async function generateMetadata() {
  const loaded = await loadProgramForPage('cdl-training');
  if (!loaded) return { title: 'CDL Training' };
  const p = loaded.program;
  return {
    title: p.metaTitle ?? p.title ?? 'CDL Training',
    description: p.metaDescription ?? p.subtitle ?? '',
    alternates: { canonical: 'https://www.elevateforhumanity.org/programs/cdl-training' },
  };
}

