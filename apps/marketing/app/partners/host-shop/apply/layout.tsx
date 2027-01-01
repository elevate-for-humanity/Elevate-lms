import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';

// The host-shop application page is a client component, which cannot
// export metadata; its self-referential canonical lives in this
// segment layout so /partners/host-shop/apply stops serving without a
// user-selected canonical (Search Console indexing audit, Dec 27, 2026).
export const metadata: Metadata = {
  alternates: { canonical: `${PLATFORM_DEFAULTS.siteUrl}/partners/host-shop/apply` },
};

export default function HostShopApplyLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
