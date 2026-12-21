import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

export const metadata: Metadata = {
  robots: { index: false },
  title: 'Funding',
};

/**
 * Retired (owner directive, Dec 14, 2026): students are never asked to
 * confirm a funding source or submit funding paperwork. Funding is handled
 * between Elevate and the funder as a back-office matter. This route stays
 * alive only so old links and bookmarks land back on the onboarding hub
 * instead of a funding form.
 */
export default function FundingPage() {
  redirect('/onboarding/learner');
}
