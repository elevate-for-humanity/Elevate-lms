import HomeSectionNarration from './HomeSectionNarration';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowRight } from 'lucide-react';

const PATHWAYS = [
  {
    slug: 'cna',
    title: 'Certified Nursing Assistant (CNA)',
    description: 'Prepare for patient care through classroom learning, skills practice, and supervised clinical experience.',
    image: '/images/pages/cna-vitals.webp',
    imageAlt: 'Nursing assistant in blue scrubs reviewing a chart at a clinic desk',
    ctaHref: '/programs/cna',
    cta: 'View CNA Program',
  },
  {
    slug: 'cdl-training',
    title: 'CDL Training',
    description:
      'Prepare for commercial driving through permit, safety, inspection, and road-training requirements.',
    image: '/images/cdl-training-vibrant-2026.webp',
    imageAlt: 'Illustrative commercial driving training scene',
    ctaHref: '/programs/cdl-training',
    cta: 'View CDL Program',
  },
  {
    slug: 'business',
    title: 'Business & Entrepreneurship',
    description: 'Learn how to organize, launch, market, operate, and grow a business.',
    image: '/images/programs/refresh-20261101/business.webp',
    imageAlt: 'Illustrative business planning collaboration',
    ctaHref: '/programs/business-administration',
    cta: 'View Business Program',
  },
  {
    slug: 'web-development',
    title: 'Web Design & Development',
    description: 'Build responsive websites with HTML, CSS, JavaScript, and WordPress.',
    image: '/images/pages/web-development.webp',
    imageAlt: 'Hands typing on a laptop displaying website code',
    ctaHref: '/programs/web-development',
    cta: 'View Web Design Program',
  },
] as const;

export function HomeCareerPathways() {
  return (
    <section
      className="bg-white px-4 py-8 sm:py-12"
      aria-labelledby="featured-pathways-heading"
      aria-label="Choose the program you want to explore."
    >
      <div className="mx-auto max-w-6xl">
        <div className="max-w-4xl">
          <p className="text-sm font-black uppercase tracking-[0.16em] text-brand-red-700">
            Flagship opportunities
          </p>
          <h2
            id="featured-pathways-heading"
            className="mt-3 text-3xl font-black tracking-tight text-slate-950 sm:text-3xl"
          >
            Choose a path that can move you forward.
          </h2>
          <p className="mt-3 text-base leading-7 text-slate-700">
            Career-training program pages show current tuition, duration, delivery format,
            credentials, requirements, funding information, payment options, and enrollment steps.
            State or workforce funding may cover tuition for eligible participants in approved
            programs; eligibility and authorization are determined individually.
          </p>
        </div>
        <HomeSectionNarration section="pathways" />
        <div className="mt-6 grid auto-rows-fr items-stretch gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {PATHWAYS.map((p) => (
            <article
              key={p.slug}
              className="group flex h-full flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-md transition hover:-translate-y-1 hover:shadow-2xl"
            >
              <Link href={p.ctaHref} className="flex h-full flex-col">
                <div
                  data-home-card-image
                  className="relative aspect-[16/9] shrink-0 overflow-hidden bg-slate-100"
                >
                  <Image
                    src={p.image}
                    alt={p.imageAlt}
                    fill
                    className={
                      p.slug === 'cna'
                        ? 'object-contain object-center'
                        : 'object-cover object-center transition duration-500'
                    }
                    sizes="(max-width: 768px) 100vw, (max-width: 1280px) 50vw, 25vw"
                    loading="lazy"
                  />
                </div>
                <div className="flex flex-1 flex-col p-4 sm:p-5">
                  <h3 className="text-xl font-black leading-tight text-slate-950">
                    {p.slug === 'business' ? (
                      <>
                        Business & <span className="sm:hidden">Entrepre&shy;neurship</span>
                        <span className="hidden sm:inline">Entrepreneurship</span>
                      </>
                    ) : (
                      p.title
                    )}
                  </h3>
                  <p className="mt-3 text-sm leading-6 text-slate-700">{p.description}</p>
                  <span className="mt-auto inline-flex items-center gap-2 pt-5 text-sm font-extrabold text-brand-red-700">
                    {p.cta}{' '}
                    <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                  </span>
                </div>
              </Link>
            </article>
          ))}
        </div>
        <div className="mt-10 flex flex-wrap gap-3">
          <Link
            href="/programs"
            className="inline-flex items-center gap-2 rounded-xl bg-brand-red-600 px-7 py-4 font-extrabold text-white hover:bg-brand-red-700"
          >
            View All Career Programs <ArrowRight className="h-5 w-5" />
          </Link>
          <Link
            href="/check-eligibility"
            className="inline-flex items-center rounded-xl border-2 border-slate-900 px-7 py-4 font-extrabold text-slate-950 hover:bg-slate-50"
          >
            Check Funding Options
          </Link>
        </div>
      </div>
    </section>
  );
}
