import type { Metadata } from 'next';
import Link from 'next/link';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { WorkOneIndianaMap } from '@/components/workone/WorkOneIndianaMap';
import { getWorkOneRegion, WORKONE_REGIONS } from '@/data/workone/indiana-regions';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { CredentialAuthorityFootnote } from '@/components/compliance/CredentialAuthorityFootnote';

const REGION_HERO_IMAGES: Record<string, { src: string; alt: string }> = {
  'central-indiana': {
    src: '/images/heroes/workone-central-indiana-2026.webp',
    alt: 'Illustrative scene of job seekers working with a career coach at an Indianapolis career center',
  },
  'northwest-indiana': {
    src: '/images/heroes/workone-northwest-indiana-2026.webp',
    alt: 'Illustrative scene of a career advisor reviewing a resume with a job seeker at a Northwest Indiana career center',
  },
  'northeast-indiana': {
    src: '/images/heroes/workone-northeast-indiana-2026.webp',
    alt: 'Illustrative scene of adult learners practicing interview skills at a Fort Wayne career center',
  },
  'southern-indiana': {
    src: '/images/heroes/workone-southern-indiana-2026.webp',
    alt: 'Illustrative scene of a career advisor helping job seekers at a Southern Indiana career center resource fair',
  },
};

export const dynamic = 'force-dynamic';
export const revalidate = 0;


export async function generateMetadata({
  params,
}: {
  params: Promise<{ region: string }>;
}): Promise<Metadata> {
  const { region: slug } = await params;
  const region = getWorkOneRegion(slug);
  if (!region) return { title: 'WorkOne Region' };

  return {
    title: `${region.name} WorkOne Centers | Indiana Workforce Funding`,
    description: `WorkOne career centers in ${region.name}. Ask WorkOne about WIOA or Workforce Ready Grant eligibility for individually eligible ${PLATFORM_DEFAULTS.orgName} training programs.`,
    alternates: { canonical: `https://www.elevateforhumanity.org/find-workone/${slug}` },
  };
}

export default async function WorkOneRegionPage({
  params,
}: {
  params: Promise<{ region: string }>;
}) {
  const { region: slug } = await params;
  const region = getWorkOneRegion(slug);
  if (!region) notFound();
  const heroImage = REGION_HERO_IMAGES[slug] ?? REGION_HERO_IMAGES['central-indiana'];

  return (
    <div className="min-h-screen bg-white">
      <div className="bg-slate-50 border-b">
        <div className="max-w-6xl mx-auto px-4 py-3">
          <Breadcrumbs
            items={[
              { label: 'Find WorkOne', href: '/find-workone' },
              { label: region.name },
            ]}
          />
        </div>
      </div>

      <section className="py-10 px-4 border-b border-slate-100">
        <div className="max-w-4xl mx-auto">
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 mb-3">
            WorkOne — {region.name}
          </h1>
          <p className="text-slate-600 text-sm leading-relaxed">{region.description}</p>
          <p className="text-xs text-slate-500 mt-4">
            Counties: {region.counties.join(', ')}
          </p>
          <Link
            href="/programs"
            className="inline-block mt-4 text-sm font-semibold text-brand-blue-700 hover:underline"
          >
            {PLATFORM_DEFAULTS.orgName} training programs in this region →
          </Link>
        </div>
      </section>

      <div className="relative aspect-[21/9] w-full overflow-hidden">
        <Image src={heroImage.src} alt={heroImage.alt} fill priority sizes="100vw" className="object-cover" />
      </div>

      <WorkOneIndianaMap region={region} />

      <CredentialAuthorityFootnote />
    </div>
  );
}
