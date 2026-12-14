import { redirect } from 'next/navigation';
import { getLmsUrl } from '@/lib/utils/siteUrl';

export const metadata = { robots: { index: false, follow: false } };

export default function OnboardingPage() {
  redirect(`${getLmsUrl()}/host-shop/onboarding`);
}
