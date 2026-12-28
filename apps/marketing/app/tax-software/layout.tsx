import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { headers } from 'next/headers';
import { PUBLIC_SITE_ORIGIN } from '@/lib/navigation/public-route-registry';
import { isSupersonicHost, SUPERSONIC_ORIGIN } from '@/lib/tax-software/supersonic-discovery';

/**
 * The tax-software pages declare relative canonicals (e.g.
 * '/tax-software/about'), which Next resolves against metadataBase.
 * The root layout pins metadataBase to the Elevate origin, so on
 * supersonicfastcash.org those same pages canonicalized THEMSELVES to
 * elevateforhumanity.org — while Supersonic's own sitemap lists them
 * on their own origin, and Google indexed the Elevate copies and
 * dropped the Supersonic ones (Search Console "Duplicate without
 * user-selected canonical", Dec 24, 2026). Rebase this subtree on the
 * serving host: Supersonic's own domain resolves against its own
 * origin; every other host keeps the platform origin, unchanged.
 */
export async function generateMetadata(): Promise<Metadata> {
  const host = ((await headers()).get('host') ?? '')
    .split(',')[0]
    .trim()
    .split(':')[0]
    .toLowerCase();
  return {
    metadataBase: new URL(isSupersonicHost(host) ? SUPERSONIC_ORIGIN : PUBLIC_SITE_ORIGIN),
  };
}

export default function TaxSoftwareLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
