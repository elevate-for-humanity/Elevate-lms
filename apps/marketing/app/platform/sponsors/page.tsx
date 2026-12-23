import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import Link from 'next/link';
import ModernLandingHero from '@/components/landing/ModernLandingHero';
import {
  Shield,
  TrendingUp,
  Users,
  Check,
  Globe,
  Building2,
  ArrowRight,
} from 'lucide-react';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Sponsors | Elevate Workforce OS',
  description:
    'Sponsor licensing for the Elevate Workforce OS. System of record for programs with signature-driven activation and audit-ready reporting.',
  alternates: {
    canonical: 'https://www.elevateforhumanity.org/platform/sponsors',
  },
};

export default async function SponsorLicensingPage() {
  return (
    <div className="bg-white">
            <div className="max-w-7xl mx-auto px-4 py-4">
        <Breadcrumbs items={[{ label: "Platform", href: "/platform" }, { label: "Sponsors" }]} />
        <p className="text-sm text-slate-600 mt-1">Part of the <Link href="/platform" className="text-brand-red-600 font-medium hover:underline">Elevate Workforce Operating System</Link>.</p>
      </div>
{/* Hero Banner */}
      <ModernLandingHero
        badge="Sponsor-in-a-Box Licensing"
        headline="License Our Apprenticeship"
        accentText="Infrastructure"
        subheadline="Operate Compliant, Funded Programs Without Building From Scratch"
        description="The platform serves as the system of record for programs. Program activation is driven by required signatures. Tasks, milestones, and reporting are initialized automatically. All actions are logged for audit and reimbursement purposes."
        imageSrc="/images/pages/platform-page-11.webp"
        imageAlt="Apprenticeship Licensing Partnership"
        primaryCTA={{ text: "Partner With Us", href: "/contact?topic=sponsor-licensing" }}
        secondaryCTA={{ text: "Contact Us", href: "/contact?topic=sponsor-licensing" }}
        features={[
          "RAPIDS lifecycle tracking • DOL compliance built-in",
          "WIOA/WRG-safe infrastructure • Audit-defensible systems",
          "White-label ready • Deploy in weeks, not years"
        ]}
        imageOnRight={true}
      />

      {/* What's Included */}
      <section className="py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-16">
            <h2 className="text-4xl md:text-5xl font-bold text-black mb-4">
              What You Get
            </h2>
            <p className="text-xl text-black">
              State-grade workforce infrastructure
            </p>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-8">
            {[
              {
                icon: Shield,
                title: 'Compliance Built-In',
                description:
                  'RAPIDS tracking, WIOA/WRG compatibility, audit logs, SOC-style controls',
              },
              {
                icon: TrendingUp,
                title: 'Performance Dashboards',
                description:
                  'ETPL metrics, retention rates, completion tracking, real-time reporting',
              },
              {
                icon: Users,
                title: 'Role-Based Access',
                description:
                  'Sponsor, employer, WorkOne views with appropriate permissions',
              },
              {
                icon: Globe,
                title: 'Multi-State Ready',
                description:
                  'State rules engine, tenant licensing, white-label branding',
              },
              {
                icon: Building2,
                title: 'Employer Tools',
                description:
                  'Onboarding workflows, MOU templates, WOTC tracking, billing integration',
              },
              {
                icon: Check,
                title: 'Audit-Ready',
                description:
                  'One-click exports, monitoring bundles, immutable audit logs',
              },
            ].map((feature, i) => (
              <div key={i} className="bg-white rounded-2xl p-6">
                <div className="w-12 h-12 bg-brand-blue-100 rounded-xl flex items-center justify-center mb-4">
                  <feature.icon className="w-6 h-6 text-brand-blue-600" />
                </div>
                <h3 className="text-xl font-bold text-black mb-2">
                  {feature.title}
                </h3>
                <p className="text-black">{feature.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Disclaimer */}
      <section className="py-8 border-t border-slate-200">
        <div className="max-w-4xl mx-auto px-4 text-center">
          <p className="text-sm text-slate-600">
            Credentials and instructional partners may be provided by the licensee. 
            Licensing covers platform access, automation infrastructure, and compliance reporting.
          </p>
        </div>
      </section>

      {/* CTA */}
      <section className="py-20 bg-brand-blue-700   text-white">
        <div className="max-w-4xl mx-auto px-4 text-center">
          <h2 className="text-4xl md:text-5xl font-bold mb-6">
            Ready to License?
          </h2>
          <p className="text-2xl mb-10 text-white/90">
            Let's discuss how we can work together.
          </p>
          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <Link
              href="/store/licensing"
              className="inline-flex items-center justify-center gap-2 bg-white text-brand-blue-600 hover:bg-white px-10 py-5 rounded-xl font-bold text-lg transition shadow-2xl"
            >
              Get Started <ArrowRight className="w-5 h-5" />
            </Link>
            <Link
              href="/contact?topic=sponsor-licensing"
              className="inline-flex items-center justify-center gap-2 bg-white/10 backdrop-blur-sm hover:bg-white/20 border-2 border-white text-white px-10 py-5 rounded-xl font-bold text-lg transition"
            >
              Licensing Questions
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
