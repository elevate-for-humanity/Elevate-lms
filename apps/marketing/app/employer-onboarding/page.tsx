import { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { Building2, Zap, KeyRound, ClipboardList, Rocket } from 'lucide-react';
import EmployerApplicationForm from '../apply/employer/EmployerApplicationForm';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Employer Onboarding | Partner With Elevate for Humanity',
  description:
    'Apply to partner with Elevate for Humanity. Your partnership is approved automatically when you submit — no review wait. Complete your onboarding in the employer portal and your account activates on its own.',
  alternates: {
    canonical: 'https://www.elevateforhumanity.org/employer-onboarding',
  },
};

const STEPS = [
  {
    icon: Zap,
    title: '1. Apply — approval is automatic',
    text: 'Complete the application below and your employer partnership is approved the moment you submit it. There is no review queue and no waiting on an administrator.',
  },
  {
    icon: KeyRound,
    title: '2. Open your employer portal',
    text: 'Your confirmation email carries your portal access link. Set your password and sign in — your employer account is created for you when you apply.',
  },
  {
    icon: ClipboardList,
    title: '3. Complete your onboarding',
    text: 'In the portal: confirm your company profile, tell us your hiring needs, review orientation, sign the partnership agreement, and upload your documents. Every document is approved as soon as you upload it.',
  },
  {
    icon: Rocket,
    title: '4. Your account activates itself',
    text: 'When your onboarding is complete, your employer account activates automatically and your welcome email arrives. Then post openings and connect with trained candidates.',
  },
];

export default async function EmployerOnboardingPage() {
  return (
    <div className="min-h-screen bg-slate-50">
      {/* Hero */}
      <div className="relative h-[200px] sm:h-[260px] overflow-hidden bg-slate-900">
        <Image src="/images/heroes/employer-onboarding-2026.webp" alt="Illustrative scene of an employer shaking hands with a workforce advisor while welcoming a new employee" fill priority sizes="100vw" className="object-cover" />
        <div className="absolute inset-0 bg-gradient-to-br from-slate-900/80 via-slate-800/70 to-brand-orange-900/80" />
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="text-center text-white px-4">
            <Building2 className="w-12 h-12 mx-auto mb-4 text-brand-orange-400" />
            <h1 className="text-3xl sm:text-4xl font-bold mb-2">Employer Onboarding</h1>
            <p className="text-lg text-slate-300">
              Apply once — you&apos;re approved automatically, and onboarding happens in your portal.
            </p>
          </div>
        </div>
      </div>

      {/* Breadcrumbs */}
      <div className="bg-white border-b">
        <div className="max-w-6xl mx-auto px-4 py-3">
          <Breadcrumbs items={[{ label: 'Employers', href: '/employers' }, { label: 'Employer Onboarding' }]} />
        </div>
      </div>

      {/* How it works */}
      <section className="bg-white border-b border-slate-200 py-12">
        <div className="max-w-6xl mx-auto px-4">
          <h2 className="text-2xl font-bold text-center mb-8">How Employer Onboarding Works</h2>
          <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-6">
            {STEPS.map((step) => (
              <div key={step.title} className="p-6 bg-slate-50 rounded-xl">
                <step.icon className="w-10 h-10 mb-3 text-brand-orange-600" />
                <h3 className="font-bold mb-2">{step.title}</h3>
                <p className="text-sm text-slate-600">{step.text}</p>
              </div>
            ))}
          </div>
          <p className="text-center text-slate-600 mt-8">
            Partnering is free — no fees and no tiers, ever. Questions? Call {PLATFORM_DEFAULTS.mainPhone}.
          </p>
        </div>
      </section>

      {/* Application Section */}
      <section className="max-w-4xl mx-auto px-4 sm:px-6 py-12">
        <div className="text-center mb-8">
          <p className="text-xs font-semibold tracking-widest text-brand-orange-700 uppercase mb-2">
            Get Started
          </p>
          <h2 className="text-3xl sm:text-4xl font-bold mb-3">Apply to Become a Partner</h2>
          <p className="text-lg text-slate-600 max-w-2xl mx-auto">
            Complete the form below. Your partnership is approved as soon as you submit, and your
            portal access is issued right away — then finish onboarding at your own pace.
          </p>
        </div>

        <div className="bg-white rounded-2xl shadow-lg border border-slate-200 p-6 sm:p-8">
          <EmployerApplicationForm />
        </div>

        <div className="mt-8 text-center">
          <p className="text-slate-600 mb-4">Want to learn more first?</p>
          <div className="flex flex-wrap justify-center gap-4">
            <Link
              href="/contact"
              className="px-6 py-3 bg-white border-2 border-slate-300 text-slate-700 font-semibold rounded-lg hover:border-brand-orange-500 hover:text-brand-orange-600 transition-colors"
            >
              Contact Us
            </Link>
            <Link
              href="/hire-graduates"
              className="px-6 py-3 bg-white border-2 border-slate-300 text-slate-700 font-semibold rounded-lg hover:border-brand-orange-500 hover:text-brand-orange-600 transition-colors"
            >
              Hire Our Graduates
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
