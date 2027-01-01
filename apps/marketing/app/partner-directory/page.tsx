import { publicArtworkMetadata } from '@/lib/marketing/artwork-metadata';
import Image from 'next/image';
import { Metadata } from 'next';
import { PartnerDirectory } from '@/components/marketing/PartnerDirectory';

export const metadata: Metadata = {
  title: 'Partner Directory',
  keywords: ['partners', 'directory', 'testing', 'employers', 'training', 'host shops'],
  description:
    'Our partner network includes testing centers, training providers, employers, and host shops.',
  ...publicArtworkMetadata({
    path: '/partner-directory',
    image: '/images/refresh-20261014/business.webp',
    alt: 'Illustrative professionals collaborating on workforce goals',
    title: 'Partner Directory',
    description:
      'Our partner network includes testing centers, training providers, employers, and host shops.',
  }),
};

export const dynamic = 'force-dynamic';

export default async function PartnerDirectoryPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; type?: string }>;
}) {
  const params = await searchParams;
  return (
    <>
      <div className="relative aspect-[21/9] w-full overflow-hidden">
        <Image src="/images/heroes/partner-directory-2026.webp" alt="Illustrative scene of professionals networking at a partner event in a bright training center atrium" fill priority sizes="100vw" className="object-cover" />
      </div>
      <PartnerDirectory basePath="/partner-directory" query={params.q} type={params.type} />
    </>
  );
}
