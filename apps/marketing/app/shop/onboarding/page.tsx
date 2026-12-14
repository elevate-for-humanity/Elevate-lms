import { redirect } from 'next/navigation';
import { getLmsUrl } from '@/lib/utils/siteUrl';

export default function OnboardingPage() {
  redirect(`${getLmsUrl()}/host-shop/onboarding`);
}
