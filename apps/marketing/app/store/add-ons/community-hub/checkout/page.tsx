import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

export const dynamic = 'force-static';
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function CommunityHubCheckoutPage() {
  redirect('/store/add-ons/community-hub');
}
