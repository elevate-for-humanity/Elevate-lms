import { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import AITeamConsole from '@/components/platform/AITeamConsole';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'AI Team | Elevate LMS',
  description: 'PARIS combines admissions, learning support, operations, and compliance in one workspace.',
  robots: { index: false, follow: false },
};

export default async function LearnerAITeamPage() {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  if (!user) redirect('/login?redirect=/lms/ai-team');

  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-6 md:px-6 md:py-8">
      <AITeamConsole unified title="PARIS" />
    </main>
  );
}
