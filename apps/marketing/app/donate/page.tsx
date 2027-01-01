import type { Metadata } from 'next';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import DonateClient from './DonateClient';

export const dynamic = 'force-dynamic';

// The donation form itself is a client component (DonateClient), which
// cannot export metadata; the page's self-referential canonical lives
// here so /donate stops serving without a user-selected canonical
// (Search Console indexing audit, Dec 27, 2026).
export const metadata: Metadata = {
  alternates: { canonical: `${PLATFORM_DEFAULTS.siteUrl}/donate` },
};

export default function DonatePage() {
  return <DonateClient />;
}
