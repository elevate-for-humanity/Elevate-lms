import { publicArtworkMetadata } from '@/lib/marketing/artwork-metadata';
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
  return <PartnerDirectory basePath="/partner-directory" query={params.q} type={params.type} />;
}
