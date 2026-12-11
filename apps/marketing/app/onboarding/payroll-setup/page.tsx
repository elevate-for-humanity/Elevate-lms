import { Metadata } from 'next';
import { generateInternalMetadata } from '@/lib/seo/metadata';

export const metadata: Metadata = generateInternalMetadata({
  title: 'Payroll Setup',
  description: 'Payroll setup for new employees.',
  path: '/onboarding/payroll-setup',
});

import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import PayrollSetupForm from './PayrollSetupForm';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const dynamic = 'force-dynamic';

export default async function PayrollSetupPage() {
  const supabase = await createClient();

  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;

  if (!user) {
    redirect('/login?redirect=/onboarding/payroll-setup');
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, full_name, email, role')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || !profile.role) {
    redirect('/onboarding/start');
  }

  return <PayrollSetupForm user={user} profile={profile} rateConfigs={[]} existingProfile={null} />;
}
