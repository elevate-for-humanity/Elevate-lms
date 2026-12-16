import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { TwoFactorSettings, SignOutOtherSessions } from '@/components/lms/SecuritySettingsActions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Security Settings | Student Portal' };

export default async function LearnerSecuritySettingsPage() {
  const supabase = await createClient();
  const { user } = await getVerifiedUser(supabase);
  if (!user) redirect('/login?redirect=/lms/settings/security');
  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <Link href="/lms/settings" className="text-sm font-semibold text-brand-blue-700 underline">← Settings</Link>
      <h1 className="mt-4 text-3xl font-bold text-slate-900">Security</h1>
      <div className="mt-6 space-y-6">
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900">Password</h2>
          <p className="mt-1 text-sm text-slate-700">Change your password to keep your account secure.</p>
          <Link href="/auth/reset-password" className="mt-4 inline-block rounded-lg bg-brand-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-blue-700">
            Change Password
          </Link>
        </section>
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900">Two-Factor Authentication</h2>
          <p className="mt-1 text-sm text-slate-700">Add an extra layer of security with an authenticator app code at sign-in.</p>
          <TwoFactorSettings />
        </section>
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900">Active Sessions</h2>
          <p className="mt-1 text-sm text-slate-700">Signed in as {user.email}. Sign out every other device if you do not recognize a session.</p>
          <SignOutOtherSessions />
        </section>
      </div>
    </main>
  );
}
