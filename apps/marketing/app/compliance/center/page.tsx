import { publicArtworkMetadata } from '@/lib/marketing/artwork-metadata';
import { PublicPageLead } from '@/components/site/PublicPageLead';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { FileText, Shield, Scale, Users, Accessibility } from 'lucide-react';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { RAPIDS_SPONSOR_LABEL } from '@/lib/workforce-ids';

export const revalidate = 3600;

export const metadata: Metadata = {
  title: 'Public Compliance Center',
  description: `Policies, credential disclosures, equal opportunity, grievance process, and workforce compliance documents for ${PLATFORM_DEFAULTS.orgName}.`,
  alternates: { canonical: 'https://www.elevateforhumanity.org/compliance/center' },

  ...publicArtworkMetadata({
    path: '/compliance/center',
    image: '/images/refresh-20261014/business.webp',
    alt: 'Illustrative workforce team organizing program documentation',
    title: 'Public Compliance Center',
    description: `Policies, credential disclosures, equal opportunity, grievance process, and workforce compliance documents for ${PLATFORM_DEFAULTS.orgName}.`,
  }),
};

const SECTIONS = [
  {
    title: 'Legal & Privacy',
    icon: Scale,
    links: [
      { href: '/legal', label: 'Terms of Service' },
      { href: '/privacy', label: 'Privacy Policy' },
      { href: '/security-and-data-protection', label: 'Data Protection Statement' },
      { href: '/policies', label: 'All Policies Index' },
    ],
  },
  {
    title: 'Equal Opportunity & Grievances',
    icon: Users,
    links: [
      { href: '/equal-opportunity', label: 'Equal Opportunity Statement' },
      { href: '/federal-compliance', label: 'Federal Compliance (WIOA, ADA)' },
      { href: '/grievance', label: 'Complaint & Grievance Process' },
      { href: '/legal/student-handbook', label: 'Student Handbook' },
    ],
  },
  {
    title: 'Credentials & Apprenticeship',
    icon: Shield,
    links: [
      { href: '/compliance', label: 'Credential Disclosure Hub' },
      { href: '/credentials', label: 'Credential Authority Separation' },
      { href: '/apprenticeships', label: `Apprenticeship Programs (${RAPIDS_SPONSOR_LABEL})` },
      {
        href: 'https://app.elevateforhumanity.org/verify-credentials',
        label: 'Verify Credentials',
      },
    ],
  },
  {
    title: 'Funding & Refunds',
    icon: FileText,
    links: [
      { href: '/tuition-fees#refund', label: 'Refund Policy' },
      { href: '/satisfactory-academic-progress', label: 'Satisfactory Academic Progress' },
      { href: '/compliance/wioa', label: 'WIOA / ETPL Compliance' },
      { href: '/funding', label: 'Funding Overview' },
    ],
  },
  {
    title: 'Accessibility',
    icon: Accessibility,
    links: [
      { href: '/accessibility', label: 'Accessibility Statement' },
      { href: '/consumer-education', label: 'Consumer Education' },
    ],
  },
];

export default function ComplianceCenterPage() {
  return (
    <div className="min-h-screen bg-white">
      <PublicPageLead
        image="/images/refresh-20261014/business.webp"
        alt="Illustrative workforce team organizing program documentation"
        actions={[
          { href: '/compliance/workforce-partnership-packet', label: 'View partnership packet' },
          { href: '/contact', label: 'Contact the team' },
        ]}
      />

      <div className="max-w-6xl mx-auto px-4 py-3">
        <Breadcrumbs items={[{ label: 'Compliance Center' }]} />
      </div>

      <section className="bg-brand-blue-800 text-white py-14 px-6 text-center">
        <h1 className="text-3xl sm:text-4xl font-extrabold mb-3">Public Compliance Center</h1>
        <p className="text-brand-blue-100 text-sm max-w-2xl mx-auto">
          Workforce reviewers, funders, and partners can find policies, credential disclosures, and
          complaint processes in one place.
        </p>
      </section>

      <section className="max-w-4xl mx-auto px-4 py-12 grid sm:grid-cols-2 gap-6">
        {SECTIONS.map((section) => (
          <div key={section.title} className="rounded-xl border border-slate-200 p-5">
            <div className="flex items-center gap-2 mb-4">
              <section.icon className="w-5 h-5 text-brand-red-600" aria-hidden />
              <h2 className="font-extrabold text-slate-900">{section.title}</h2>
            </div>
            <ul className="space-y-2">
              {section.links.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="text-sm text-brand-blue-700 font-semibold hover:underline"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      <section className="max-w-4xl mx-auto px-4 pb-12">
        <h2 className="text-2xl font-extrabold text-slate-900 mb-3">Registrations &amp; Certifications</h2>
        <p className="text-sm leading-6 text-slate-600 mb-6">
          The registrations, sponsor status, and testing authorizations below are on file for
          Elevate for Humanity and its operating entities. Contract-specific commitments belong in
          the executed agreement; reviewers may request the underlying record for any item listed.
        </p>
        <dl className="divide-y divide-slate-200 border-y border-slate-200">
          <div className="py-4">
            <dt className="font-bold text-slate-900">Legal entity</dt>
            <dd className="mt-1 text-sm leading-6 text-slate-700">
              2Exclusive LLC-S, doing business as Elevate for Humanity Career &amp; Technical
              Institute, 120 East Market St, Suite 930, Indianapolis, IN 46204.
            </dd>
          </div>
          <div className="py-4">
            <dt className="font-bold text-slate-900">Indiana vendor registration</dt>
            <dd className="mt-1 text-sm leading-6 text-slate-700">
              Registered with the Indiana Department of Administration, Procurement Division —
              Bidder ID 0000067741 (2EXCLUSIVE LLC-S), status Registered.
            </dd>
          </div>
          <div className="py-4">
            <dt className="font-bold text-slate-900">Federal registration (SAM.gov)</dt>
            <dd className="mt-1 text-sm leading-6 text-slate-700">
              2EXCLUSIVE LLC-S — UEI VX2GK5S8SZH8, CAGE 0QH19. Selfish Inc. — UEI H3NUZZ6BMDA7,
              CAGE 0Q856.
            </dd>
          </div>
          <div className="py-4">
            <dt className="font-bold text-slate-900">Registered Apprenticeship Sponsor</dt>
            <dd className="mt-1 text-sm leading-6 text-slate-700">
              U.S. Department of Labor Registered Apprenticeship Sponsor — {RAPIDS_SPONSOR_LABEL}.
            </dd>
          </div>
          <div className="py-4">
            <dt className="font-bold text-slate-900">Indiana ETPL training provider</dt>
            <dd className="mt-1 text-sm leading-6 text-slate-700">
              Listed on Indiana&apos;s Eligible Training Provider List (ETPL) through INTraining,
              with programs approved for WIOA and Workforce Ready Grant funding. See{' '}
              <Link href="/compliance/wioa" className="font-semibold text-brand-blue-700 hover:underline">
                WIOA / ETPL compliance
              </Link>
              .
            </dd>
          </div>
          <div className="py-4">
            <dt className="font-bold text-slate-900">EPA Section 608 testing (ESCO)</dt>
            <dd className="mt-1 text-sm leading-6 text-slate-700">
              ESCO Institute testing provider for EPA Section 608 certification, with exams
              proctored in-house, including at a Mainstream Engineering approved proctor location.
            </dd>
          </div>
          <div className="py-4">
            <dt className="font-bold text-slate-900">Certiport Authorized Testing Center</dt>
            <dd className="mt-1 text-sm leading-6 text-slate-700">
              Authorized testing center for Certiport certification exams, including Microsoft
              Office Specialist and IC3 Digital Literacy.
            </dd>
          </div>
          <div className="py-4">
            <dt className="font-bold text-slate-900">ByBlack Certified Business</dt>
            <dd className="mt-1 text-sm leading-6 text-slate-700">
              ByBlack Certified Business (U.S. Black Chambers, Inc.), listed in the national
              ByBlack directory.
            </dd>
          </div>
          <div className="py-4">
            <dt className="font-bold text-slate-900">IRS VITA site</dt>
            <dd className="mt-1 text-sm leading-6 text-slate-700">
              Selfish Inc. operates an IRS-authorized Volunteer Income Tax Assistance (VITA) site —
              SIDN S28011182.
            </dd>
          </div>
          <div className="py-4">
            <dt className="font-bold text-slate-900">Accessibility</dt>
            <dd className="mt-1 text-sm leading-6 text-slate-700">
              WCAG 2.2 Level AA is the conformance target for public and authenticated web
              experiences. See the{' '}
              <Link href="/accessibility" className="font-semibold text-brand-blue-700 hover:underline">
                accessibility statement
              </Link>
              .
            </dd>
          </div>
          <div className="py-4">
            <dt className="font-bold text-slate-900">Student records privacy</dt>
            <dd className="mt-1 text-sm leading-6 text-slate-700">
              Student records are handled under FERPA-aligned practices, including consent
              management, role-based access, and audit logging. See the{' '}
              <Link href="/ferpa" className="font-semibold text-brand-blue-700 hover:underline">
                FERPA information page
              </Link>{' '}
              and the{' '}
              <Link href="/privacy" className="font-semibold text-brand-blue-700 hover:underline">
                privacy policy
              </Link>
              .
            </dd>
          </div>
        </dl>
      </section>

      <section className="max-w-3xl mx-auto px-4 pb-16 text-center">
        <p className="text-sm text-slate-600 mb-4">
          Questions from a workforce board or state agency? Contact compliance at{' '}
          <a
            href="mailto:carlina@elevateforhumanity.org"
            className="font-semibold text-brand-blue-700 hover:underline"
          >
            carlina@elevateforhumanity.org
          </a>
        </p>
        <Link
          href="/impact/methodology"
          className="text-sm font-bold text-brand-red-600 hover:underline"
        >
          How we measure outcomes →
        </Link>
      </section>
    </div>
  );
}
