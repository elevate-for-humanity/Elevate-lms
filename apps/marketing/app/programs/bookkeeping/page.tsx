import type { Metadata } from 'next';
import Link from 'next/link';
import { PublicPageLead } from '@/components/site/PublicPageLead';
import { BOOKKEEPING_MODULE_HOURS } from '@/lib/programs/bookkeeping-schedule';
import { catalogTuitionDollars } from '@/lib/programs/catalog-tuition';
import { createPublicClient } from '@/lib/supabase/public';
import { getStaticProgram } from '@/data/programs';

export const metadata: Metadata = {
  title: 'Bookkeeping / Financial Literacy | Elevate for Humanity',
  description: 'View the bookkeeping training outline and a conversation with Regions Bank about financial literacy.',
  alternates: { canonical: 'https://www.elevateforhumanity.org/programs/bookkeeping' },
};

export const revalidate = 3600;

/**
 * Tuition for this page reads the published program row — the same canonical
 * source every other program surface quotes (public.programs.price, via the
 * price-first catalog precedence). The governed static record is only the
 * outage fallback, mirroring loadProgramForPage. A price is never hardcoded
 * here and never invented when neither source carries one.
 */
async function loadBookkeepingTuitionLabel(): Promise<string> {
  try {
    const db = createPublicClient();
    const { data: row, error } = await db
      .from('programs')
      .select('price,tuition,total_cost')
      .eq('slug', 'bookkeeping')
      .eq('published', true)
      .eq('is_active', true)
      .neq('status', 'archived')
      .abortSignal(AbortSignal.timeout(8000))
      .maybeSingle();
    if (!error && row) {
      const dollars = catalogTuitionDollars(row);
      if (dollars > 0) {
        return dollars.toLocaleString('en-US', {
          style: 'currency',
          currency: 'USD',
          minimumFractionDigits: 0,
        });
      }
    }
  } catch {
    // Governed static fallback below.
  }
  return getStaticProgram('bookkeeping')?.selfPayCost ?? 'Contact admissions';
}

export default async function BookkeepingVideoPage() {
  const tuitionLabel = await loadBookkeepingTuitionLabel();
  return (
    <main className="min-h-screen bg-white text-slate-950">
      <PublicPageLead
        image="/images/refresh-20261014/business.webp"
        alt="Instructor and learners reviewing business and bookkeeping records on laptops"
        actions={[]}
      />
      <section className="mx-auto max-w-5xl space-y-6 px-4 py-12 sm:px-6 sm:py-16">
        <p className="text-sm font-bold uppercase tracking-widest text-blue-800">Elevate for Humanity</p>
        <h1 className="text-3xl font-black sm:text-5xl">Bookkeeping / Financial Literacy</h1>
        <p className="max-w-3xl text-lg leading-8 text-slate-700">
          Explore how financial literacy, bookkeeping, and business training connect with practical banking conversations.
        </p>
        <section aria-labelledby="bookkeeping-tuition" className="rounded-2xl border border-slate-200 bg-slate-50 p-5 sm:p-6">
          <p className="text-xs font-black uppercase tracking-[0.16em] text-slate-700">Self-Pay Tuition</p>
          <div id="bookkeeping-tuition" className="mt-2 text-3xl font-black text-slate-950">{tuitionLabel}</div>
          <p className="mt-3 max-w-3xl leading-7 text-slate-700">
            Tuition is the published program price. After your application is reviewed, choose
            the payment path that fits your budget — pay in full or ask admissions about
            payment-plan options before you commit.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2">
            <Link href="/apply?program=bookkeeping" className="inline-flex min-h-12 items-center justify-center rounded-xl bg-blue-800 px-5 py-3 font-bold text-white">
              Apply for Bookkeeping
            </Link>
            <Link href="https://app.elevateforhumanity.org/learner/dashboard" className="inline-flex min-h-11 items-center font-bold text-blue-800 underline">Open student dashboard</Link>
          </div>
          <p className="mt-3 text-sm text-slate-600">Current students continue through the student dashboard.</p>
        </section>
        <section aria-labelledby="bookkeeping-outline" className="space-y-4">
          <h2 id="bookkeeping-outline" className="text-2xl font-bold">Program outline</h2>
          <ul className="grid list-disc gap-x-8 gap-y-2 pl-5 sm:grid-cols-2">
            {BOOKKEEPING_MODULE_HOURS.map(({ label }) => <li key={label}>{label}</li>)}
          </ul>
        </section>
        <section aria-labelledby="michael-video" className="space-y-4 rounded-2xl border border-slate-200 p-4 sm:p-6">
          <h2 id="michael-video" className="text-2xl font-bold">Meet Michael Hoover of Regions Bank</h2>
          <p className="leading-7 text-slate-700">Watch our 1-minute, 17-second spotlight, narrated by PARIS.</p>
          <iframe
            title="Elevate Meets Regions Bank — Michael Hoover — PARIS"
            src="https://open.spotify.com/embed/episode/5oL9hZPhgmCkXOliXYY15l?utm_source=generator"
            className="h-[352px] w-full rounded-xl border-0"
            allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
            allowFullScreen
            loading="lazy"
          />
          <a href="https://open.spotify.com/episode/5oL9hZPhgmCkXOliXYY15l?si=fAU1rSNPQgqLRAEd-UVWhw" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-12 items-center rounded-xl bg-blue-800 px-5 py-3 font-bold text-white">
            Watch the full video on Spotify
          </a>
          <p className="text-sm text-slate-600">For video playback, open the episode on Spotify.</p>
        </section>
      </section>
    </main>
  );
}
