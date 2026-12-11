import { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { Key, Smartphone, History, Mail } from 'lucide-react';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Security Settings',
  keywords: ["security", "data protection", "privacy", "FERPA"], description: 'Manage your account security settings.',
};

export default async function SecuritySettingsPage() {
  const supabase = await createClient();

  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;

  if (!user) {
    redirect('/login?redirect=/account/settings/security');
  }

  return (
    <div className="min-h-screen bg-white">
      <div className="bg-white border-b">
        <div className="max-w-4xl mx-auto px-4 py-4">
          <Breadcrumbs
            items={[
              { label: 'Account', href: '/account' },
              { label: 'Settings', href: '/account/settings' },
              { label: 'Security' },
            ]}
          />
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-4 py-8">
        <h1 className="text-2xl font-bold text-slate-900 mb-6">Security Settings</h1>

        <div className="space-y-6">
          {/* Password */}
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <div className="flex items-start gap-4">
              <div className="p-3 bg-brand-blue-100 rounded-lg">
                <Key className="w-6 h-6 text-brand-blue-600" />
              </div>
              <div className="flex-1">
                <h2 className="text-lg font-semibold text-slate-900">Password</h2>
                <p className="text-slate-700 text-sm mt-1">
                  Change your password to keep your account secure.
                </p>
                <Link
                  href="/auth/reset-password"
                  className="mt-4 inline-block px-4 py-2 bg-brand-blue-600 text-white rounded-lg hover:bg-brand-blue-700 transition font-medium text-sm"
                >
                  Change Password
                </Link>
              </div>
            </div>
          </div>

          {/* Email / Username */}
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <div className="flex items-start gap-4">
              <div className="p-3 bg-slate-100 rounded-lg">
                <Mail className="w-6 h-6 text-slate-600" />
              </div>
              <div className="flex-1">
                <h2 className="text-lg font-semibold text-slate-900">Email Address (Username)</h2>
                <p className="text-slate-700 text-sm mt-1">
                  Your email address is your username. You can update it in your profile.
                </p>
                <p className="text-slate-500 text-xs mt-1">
                  Logged in as: <span className="font-mono">{user.email}</span>
                </p>
                <Link
                  href="/account/profile"
                  className="mt-4 inline-block px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 transition font-medium text-sm"
                >
                  Update Email
                </Link>
              </div>
            </div>
          </div>

          {/* Two-Factor Authentication */}
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <div className="flex items-start gap-4">
              <div className="p-3 bg-brand-green-100 rounded-lg">
                <Smartphone className="w-6 h-6 text-brand-green-600" />
              </div>
              <div className="flex-1">
                <h2 className="text-lg font-semibold text-slate-900">Two-Factor Authentication</h2>
                <p className="text-slate-700 text-sm mt-1">
                  Add an extra layer of security to your account.
                </p>
                <div className="mt-4 flex items-center gap-4">
                  <span className="px-3 py-1 bg-yellow-100 text-yellow-800 rounded-full text-sm">
                    Not Enabled
                  </span>
                  <button className="px-4 py-2 bg-brand-green-600 text-white rounded-lg hover:bg-brand-green-700 transition">
                    Enable 2FA
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Active Sessions */}
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <div className="flex items-start gap-4">
              <div className="p-3 bg-brand-blue-100 rounded-lg">
                <History className="w-6 h-6 text-brand-blue-600" />
              </div>
              <div className="flex-1">
                <h2 className="text-lg font-semibold text-slate-900">Active Sessions</h2>
                <p className="text-slate-700 text-sm mt-1">
                  Manage devices where you're currently logged in.
                </p>
                <div className="mt-4 p-4 bg-white rounded-lg">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-medium text-slate-900">Current Session</p>
                      <p className="text-sm text-slate-700">This device</p>
                    </div>
                    <span className="px-3 py-1 bg-brand-green-100 text-brand-green-800 rounded-full text-sm">
                      Active
                    </span>
                  </div>
                </div>
                <button className="mt-4 px-4 py-2 text-brand-red-600 hover:text-brand-red-700 transition">
                  Sign Out All Other Sessions
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-8">
          <Link href="/account/settings" className="text-brand-blue-600 hover:text-brand-blue-700">
            ← Back to Settings
          </Link>
        </div>
      </div>
    </div>
  );
}
