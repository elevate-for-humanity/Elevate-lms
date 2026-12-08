import { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { ProfileForm } from './ProfileForm';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const metadata: Metadata = {
  title: 'Edit Profile | Student Portal',
  description: 'Update your personal information.',
};

export const dynamic = 'force-dynamic';

export default async function ProfileSettingsPage() {
  const supabase = await createClient();

  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;

  if (!user) {
    redirect('/login');
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  return (
    <div className="max-w-3xl mx-auto px-4 py-8">
      <Link
        href="/lms/settings"
        className="inline-flex items-center gap-2 text-slate-700 hover:text-slate-900 mb-6"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to Settings
      </Link>

      <div className="bg-white rounded-xl shadow-sm border p-8">
        <h1 className="text-2xl font-bold text-slate-900 mb-2">Edit Profile</h1>
        <p className="text-slate-700 mb-8">Update your personal information below.</p>

        <ProfileForm profile={profile} />
      </div>
    </div>
  );
}
