import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { PreferenceSettings } from '@/components/lms/PreferenceSettings';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Language & Region | Student Portal' };

export default async function LanguageSettingsPage() {
  const supabase = await createClient();
  const { user } = await getVerifiedUser(supabase);
  if (!user) redirect('/login?redirect=/lms/settings/language');
  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <Link href="/lms/settings" className="text-sm font-semibold text-brand-blue-700 underline">← Settings</Link>
      <h1 className="mt-4 text-3xl font-bold text-slate-900">Language &amp; Region</h1>
      <p className="mt-2 text-slate-700">Set your preferred language and timezone. Dates and times in the portal use your timezone.</p>
      <PreferenceSettings mode="language" />
    </main>
  );
}
