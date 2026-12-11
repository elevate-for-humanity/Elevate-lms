import { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import {
  User,
  CreditCard,
  Key,
  Bell,
  Shield,
  FileText,
  ChevronRight,
  Settings,
  LogOut,
} from 'lucide-react';
import Image from 'next/image';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'My Account',
  description: 'Manage your account settings, billing, and preferences.',
};

const accountSections = [
  {
    title: 'Profile',
    description: 'Update your personal information and photo',
    href: '/account/profile',
    icon: User,
  },
  {
    title: 'Billing & Payments',
    description: 'Plan, add-ons, invoices, and payment methods',
    href: '/account/payment-methods',
    icon: CreditCard,
  },
  {
    title: 'Invoices',
    description: 'View and download billing invoices and receipts',
    href: '/account/invoices',
    icon: FileText,
  },
  {
    title: 'Your SaaS Plan',
    description: 'View plan tier and enabled features',
    href: '/account/plan',
    icon: Settings,
  },
  {
    title: 'Licenses & Certificates',
    description: 'View and download your earned credentials',
    href: '/account/licenses',
    icon: FileText,
  },
  {
    title: 'Settings',
    description: 'Notification preferences and account settings',
    href: '/account/settings',
    icon: Settings,
  },
  {
    title: 'Security',
    description: 'Password, two-factor authentication, and login history',
    href: '/account/settings/security',
    icon: Shield,
  },
  {
    title: 'Notifications',
    description: 'Email and push notification preferences',
    href: '/account/settings/notifications',
    icon: Bell,
  },
];

export default async function AccountPage() {
  const supabase = await createClient();

  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  if (!user) redirect('/login?redirect=/account');

  const { data: profile } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  return (
    <div className="min-h-screen bg-white">
      {/* Breadcrumbs */}
      <div className="bg-white border-b">
        <div className="max-w-4xl mx-auto px-4 py-3">
          <Breadcrumbs items={[{ label: 'My Account' }]} />
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-4 py-8">
        {/* Header */}
        <div className="bg-white rounded-xl p-6 shadow-sm border mb-8">
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 bg-brand-blue-100 rounded-full flex items-center justify-center">
              {profile?.avatar_url ? (
                <Image
                  sizes="100vw"
                  src={profile.avatar_url}
                  alt={profile.full_name || 'Profile'}
                  width={64}
                  height={64}
                  className="w-16 h-16 rounded-full object-cover"
                />
              ) : (
                <User className="w-8 h-8 text-brand-blue-600" />
              )}
            </div>
            <div>
              <h1 className="text-2xl font-bold text-slate-900">
                {profile?.full_name || 'Welcome'}
              </h1>
              <p className="text-slate-700">{user.email}</p>
            </div>
          </div>
        </div>

        {/* Account Sections */}
        <div className="grid gap-4">
          {accountSections.map((section) => (
            <Link
              key={section.href}
              href={section.href}
              className="bg-white rounded-xl p-6 shadow-sm border hover:border-brand-blue-300 hover:shadow-md transition-all flex items-center gap-4"
            >
              <div className="w-12 h-12 bg-white rounded-xl flex items-center justify-center flex-shrink-0">
                <section.icon className="w-6 h-6 text-slate-700" />
              </div>
              <div className="flex-1">
                <h2 className="font-semibold text-slate-900">{section.title}</h2>
                <p className="text-slate-700 text-sm">{section.description}</p>
              </div>
              <ChevronRight className="w-5 h-5 text-slate-700" />
            </Link>
          ))}
        </div>

        {/* Sign Out */}
        <div className="mt-8 pt-8 border-t">
          <form action="/api/auth/signout" method="POST">
            <button
              type="submit"
              className="flex items-center gap-2 text-brand-red-600 hover:text-brand-red-700 font-medium"
            >
              <LogOut className="w-5 h-5" />
              Sign Out
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
