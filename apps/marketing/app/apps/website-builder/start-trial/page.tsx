import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { websiteBuilderSignupHref } from '@/lib/auth/builder-customer-entry';

export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
  },
};

export const dynamic = 'force-dynamic';

export default async function WebsiteBuilderStartTrialPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(websiteBuilderSignupHref());
  redirect('/apps/website-builder');
}
