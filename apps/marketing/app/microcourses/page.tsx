import type { Metadata } from 'next';
import HeroPicture from '@/components/marketing/HeroPicture';
import { createPublicClient } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import MicrocourseCart, { type CatalogMicrocourse } from './MicrocourseCart';

export const metadata: Metadata = {
  title: 'Microcourses | Elevate for Humanity',
  description: 'Short, employer-recognized courses from approved third-party certifiers.',
  alternates: { canonical: `${PLATFORM_DEFAULTS.siteUrl}/microcourses` },
};

export const revalidate = 300;

type PublicCatalogRow = Omit<CatalogMicrocourse, 'microcourse_providers'> & {
  provider_display_name: string;
};

function shapeRows(rows: Array<Record<string, unknown>>): CatalogMicrocourse[] {
  return rows.map((row) => {
    const { provider_display_name, microcourse_providers, ...course } = row as PublicCatalogRow & {
      microcourse_providers?: { display_name: string } | null;
    };
    return {
      ...course,
      microcourse_providers: {
        display_name:
          provider_display_name ?? microcourse_providers?.display_name ?? 'Verified provider',
      },
    } as CatalogMicrocourse;
  });
}

export default async function MicrocoursesPage() {
  const supabase = createPublicClient();
  const { data, error } = await supabase.rpc('get_public_microcourse_catalog');

  let courses: CatalogMicrocourse[] = [];
  let loadError = error;
  if (!error && data) {
    courses = shapeRows(data as Array<Record<string, unknown>>);
  } else {
    // Dec 7, 2026 repair: the live page rendered only "The catalog could not
    // be loaded" whenever the RPC failed, although the same rows are
    // readable directly under the public RLS policies ("public reads active
    // microcourses"). Fall back to the direct read and log the RPC failure
    // instead of blanking the catalog.
    logger.error(
      'MICROCOURSE_CATALOG_RPC_FAILED',
      error ?? new Error('microcourse catalog RPC returned no data'),
    );
    const fallback = await supabase
      .from('microcourses')
      .select(
        'id,slug,title,description,category,duration_hours,is_free,provider_enrollment_url,retail_price_cents,currency,microcourse_providers(display_name)',
      )
      .eq('status', 'active')
      .order('category')
      .order('title');
    if (!fallback.error && fallback.data) {
      courses = shapeRows(fallback.data as Array<Record<string, unknown>>);
      loadError = null;
    }
  }

  return (
    <main className="min-h-screen bg-slate-50">
      <HeroPicture
        src="/images/pages/student-support-hero.webp"
        alt="A learner studying course materials with books and notes at home"
        microLabel="Microcourses"
        analyticsName="microcourses"
      />
      <div className="mx-auto max-w-7xl px-5 py-16">
        <p className="font-semibold uppercase tracking-[0.2em] text-blue-700">Third-party certifications</p>
        <h1 className="mt-3 text-4xl font-black tracking-tight text-slate-950 sm:text-6xl">Microcourses</h1>
        <p className="mt-5 max-w-3xl text-lg text-slate-600">
          Start free workforce-readiness courses or buy short courses from verified third-party
          providers. The price shown on each course is the full price — it is what you pay at
          checkout, with no added fees.
        </p>
        {loadError ? (
          <div className="mt-10 rounded-2xl border border-red-200 bg-red-50 p-6 text-red-900">The catalog could not be loaded. No placeholder courses are being shown.</div>
        ) : courses.length ? (
          <div className="mt-10"><MicrocourseCart courses={courses} /></div>
        ) : (
          <div className="mt-10 rounded-2xl border border-slate-200 bg-white p-8">
            <h2 className="text-2xl font-bold">Catalog setup in progress</h2>
            <p className="mt-2 text-slate-600">Courses appear here only after the provider and its pricing are verified.</p>
          </div>
        )}
      </div>
    </main>
  );
}
