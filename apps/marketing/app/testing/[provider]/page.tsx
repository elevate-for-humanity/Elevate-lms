import { permanentRedirect } from 'next/navigation';
import { CERT_PROVIDERS } from '@/lib/testing/proctoring-capabilities';
import { ASE_ENTRY_LEVEL_INFORMATION } from '@/lib/testing/ase-entry-level';

export default async function LegacyTestingProvider({
  params,
}: {
  params: Promise<{ provider: string }>;
}) {
  const { provider } = await params;
  if (provider === 'ase') {
    permanentRedirect(`/testing#${ASE_ENTRY_LEVEL_INFORMATION.id}`);
  }
  permanentRedirect(
    CERT_PROVIDERS[provider]?.publicVisible !== false && CERT_PROVIDERS[provider]
      ? `/testing#${encodeURIComponent(provider)}`
      : '/testing',
  );
}
