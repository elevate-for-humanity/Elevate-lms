import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { PreferenceSettings } from '@/components/lms/PreferenceSettings';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Appearance | Student Portal' };

export default async function AppearanceSettingsPage() {
  const supabase = await createClient();
  const { user } = await getVerifiedUser(supabase);
  if (!user) redirect('/login?redirect=/lms/settings/appearance');
  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <Link href="/lms/settings" className="text-sm font-semibold text-brand-blue-700 underline">← Settings</Link>
      <h1 className="mt-4 text-3xl font-bold text-slate-900">Appearance</h1>
      <p className="mt-2 text-slate-700">Choose how the portal looks on your devices. Your choice is saved to your account.</p>
      <PreferenceSettings mode="appearance" />
    </main>
  );
}
