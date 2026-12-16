import { Metadata } from 'next';
import { PartnerDirectory } from '@/components/marketing/PartnerDirectory';

export const metadata: Metadata = {
  title: 'Partner Directory',
  description: 'Find workforce development partners, training providers, testing centers, and employers in our network.',
  keywords: ['workforce partners', 'training providers', 'testing centers', 'employer directory', 'apprenticeship partners'],
};

export const dynamic = 'force-dynamic';

export default async function DirectoryPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; type?: string }>;
}) {
  const params = await searchParams;
  return <PartnerDirectory basePath="/directory" query={params.q} type={params.type} />;
}
