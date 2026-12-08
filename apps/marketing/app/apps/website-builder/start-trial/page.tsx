import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { websiteBuilderSignupHref } from '@/lib/auth/builder-customer-entry';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
  },
};

export const dynamic = 'force-dynamic';

export default async function WebsiteBuilderStartTrialPage() {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  if (!user) redirect(websiteBuilderSignupHref());
  redirect('/apps/website-builder');
}
