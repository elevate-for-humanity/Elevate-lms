import { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, Quote } from 'lucide-react';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { getPublishedTestimonials } from '@/lib/marketing/public-content';

export const metadata: Metadata = {
  title: { absolute: `Success Stories & Testimonials | ${PLATFORM_DEFAULTS.orgName}` },
  description: 'Real stories from graduates who transformed their careers through our workforce training programs.',
  keywords: ['success stories', 'testimonials', 'graduates', 'career transformations', 'student outcomes'],
};

export const dynamic = 'force-dynamic';

// Shell audit M3 (2026-12-12): hardcoded named people/quotes/wages replaced
// with the same published testimonials records as /api/testimonials, with
// an honest empty state when none are published.
export default async function TestimonialsPage() {
  const testimonials = await getPublishedTestimonials();
  return (
    <div className="min-h-screen bg-white">
      <div className="bg-brand-blue-700 text-white py-14">
        <div className="max-w-6xl mx-auto px-4 text-center">
          <Quote className="w-12 h-12 mx-auto mb-4 opacity-80" />
          <h1 className="text-4xl font-bold mb-3">Success Stories</h1>
          <p className="text-lg text-white">Hear from students and graduates of {PLATFORM_DEFAULTS.orgName} in their own words.</p>
        </div>
      </div>
      <div className="max-w-6xl mx-auto px-4 py-12">
        {testimonials.length === 0 ? (
          <div className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-slate-50 p-10 text-center">
            <h2 className="text-xl font-bold text-slate-900 mb-2">Stories are being collected</h2>
            <p className="text-slate-600 mb-6">
              We publish graduate stories only with each graduate&apos;s permission, so this page fills as those
              permissions come in. In the meantime, explore our programs and outcomes.
            </p>
            <div className="flex flex-wrap justify-center gap-3">
              <Link href="/programs" className="inline-flex items-center gap-2 rounded-lg bg-brand-blue-600 px-6 py-3 font-semibold text-white hover:bg-brand-blue-700">
                Explore programs <ArrowRight className="h-4 w-4" />
              </Link>
              <Link href="/success-stories" className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-6 py-3 font-semibold text-slate-800 hover:bg-slate-50">
                Program outcomes
              </Link>
            </div>
          </div>
        ) : (
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {testimonials.map((t) => (
              <figure key={t.id} className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
                <Quote className="h-8 w-8 text-brand-blue-600" />
                <blockquote className="mt-4 text-slate-800">&ldquo;{t.quote}&rdquo;</blockquote>
                <figcaption className="mt-5">
                  <p className="font-bold text-slate-900">{t.name}</p>
                  {(t.program || t.role) && (
                    <p className="text-sm text-slate-600">{[t.program, t.role].filter(Boolean).join(' · ')}</p>
                  )}
                </figcaption>
              </figure>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
