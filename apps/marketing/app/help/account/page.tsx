import { Metadata } from 'next';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import Link from 'next/link';
import { User, Mail, Lock, CreditCard, Bell, Shield, Users, Wallet } from 'lucide-react';

export const metadata: Metadata = {
  title: 'Account Help | Elevate for Humanity',
  description: 'Help and support for your Elevate account.',
};

const PORTAL = 'https://app.elevateforhumanity.org';

const topics = [
  { icon: User, title: 'Managing Your Profile', description: 'Update your name, contact details, and profile information.', href: `${PORTAL}/account/profile` },
  { icon: Mail, title: 'Email & Notifications', description: 'Choose which emails and alerts you receive from Elevate.', href: `${PORTAL}/account/settings/notifications` },
  { icon: Lock, title: 'Password & Security', description: 'Change your password and manage account security settings.', href: `${PORTAL}/account/settings` },
  { icon: CreditCard, title: 'Billing & Payments', description: 'See your balance, payment schedule, and payment history.', href: `${PORTAL}/account/billing` },
  { icon: Wallet, title: 'Elevate Card', description: 'Learn about the Elevate prepaid card used for refunds and stipends.', href: '/card' },
  { icon: Bell, title: 'Notification Settings', description: 'Control reminders for classes, payments, and deadlines.', href: `${PORTAL}/account/settings/notifications` },
  { icon: Shield, title: 'Privacy Settings', description: 'Read the privacy policy and manage your information.', href: '/legal/privacy' },
];

export default function AccountHelpPage() {
  return (
    <div className="min-h-screen bg-white">
      <Breadcrumbs items={[{ label: 'Help', href: '/help' }, { label: 'Account' }]} />
      
      {/* Hero */}
      <section className="bg-gradient-to-br from-brand-blue-700 to-brand-blue-900 text-white py-12">
        <div className="max-w-7xl mx-auto px-4">
          <h1 className="text-3xl font-bold mb-2">Account Help</h1>
          <p className="text-blue-100">Find answers to common questions about managing your Elevate account.</p>
        </div>
      </section>

      {/* Topics */}
      <section className="py-12">
        <div className="max-w-4xl mx-auto px-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {topics.map((topic) => (
              <Link key={topic.title} href={topic.href} className="group bg-slate-50 border border-slate-200 rounded-xl p-6 hover:shadow-md hover:border-brand-blue-300 transition-all">
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 bg-brand-blue-100 rounded-lg flex items-center justify-center flex-shrink-0 group-hover:bg-brand-blue-600 transition-colors">
                    <topic.icon className="w-6 h-6 text-brand-blue-600 group-hover:text-white transition-colors" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-black group-hover:text-brand-blue-700 transition-colors">{topic.title}</h3>
                    <p className="text-sm text-slate-500">{topic.description}</p>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* Contact */}
      <section className="py-12 bg-slate-50">
        <div className="max-w-4xl mx-auto px-4 text-center">
          <h2 className="text-xl font-bold text-black mb-4">Still need help?</h2>
          <p className="text-slate-600 mb-6">Contact our support team for personalized assistance.</p>
          <Link href="/support/contact" className="inline-block bg-brand-blue-600 text-white font-semibold py-3 px-6 rounded-lg hover:bg-brand-blue-700">
            Contact Support
          </Link>
        </div>
      </section>
    </div>
  );
}
