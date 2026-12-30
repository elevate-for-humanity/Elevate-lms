import { publicArtworkMetadata } from '@/lib/marketing/artwork-metadata';
import { PublicPageLead } from '@/components/site/PublicPageLead';
import { Metadata } from 'next';
import Link from 'next/link';
import { Shield, Database, RefreshCw, CheckCircle, Mail } from 'lucide-react';

export const metadata: Metadata = {
  title: 'Disaster Recovery & Business Continuity',
  keywords: ['disaster recovery', 'business continuity', 'backup', 'data protection'],
  description:
    'How Elevate for Humanity protects its platform and data: nightly database backups, a mirrored code repository, and a documented manual recovery process.',
  ...publicArtworkMetadata({
    path: '/disaster-recovery',
    image: '/images/refresh-20261014/security.webp',
    alt: 'Illustrative data-center infrastructure for business continuity',
    title: 'Disaster Recovery & Business Continuity',
    description:
      'How Elevate for Humanity protects its platform and data: nightly database backups, a mirrored code repository, and a documented manual recovery process.',
  }),
};

export default function DisasterRecoveryPage() {
  return (
    <div className="min-h-screen bg-white">
      <PublicPageLead
        image="/images/refresh-20261014/security.webp"
        alt="Illustrative data-center infrastructure for business continuity"
        actions={[
          { href: '/contact', label: 'Discuss continuity requirements' },
          { href: '/security', label: 'Review security information' },
        ]}
      />

      <section className="relative bg-slate-950 text-white py-8 sm:py-10 overflow-hidden">
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-2 bg-green-500/20 text-green-300 px-4 py-2 rounded-full text-sm font-medium mb-6">
              <Shield className="w-4 h-4" />
              Backup &amp; Recovery
            </div>
            <h1 className="text-4xl md:text-5xl font-bold mb-6 leading-tight">
              Disaster Recovery &amp; Continuity
            </h1>
            <p className="text-xl text-blue-100 leading-relaxed mb-8">
              &ldquo;If the system goes down, what happens?&rdquo; This page describes, plainly, the
              protections that actually exist today: nightly database backups, a mirrored copy of
              our code, and a documented manual recovery process. We do not claim automatic
              failover, a hot standby site, or a contractual uptime SLA, because we do not operate
              those today.
            </p>
            <div className="flex flex-wrap gap-4">
              <Link
                href="/security"
                className="inline-flex items-center bg-brand-orange-500 hover:bg-brand-orange-600 text-white font-bold py-4 px-8 rounded-lg transition-colors"
              >
                Security Overview
              </Link>
              <Link
                href="/contact"
                className="inline-flex items-center border-2 border-white hover:bg-white hover:text-brand-blue-900 text-white font-bold py-4 px-8 rounded-lg transition-colors"
              >
                Contact Us
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="py-16 bg-slate-50 border-b">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 text-center">
            <div>
              <div className="text-3xl md:text-4xl font-bold text-brand-blue-600 mb-2">Nightly</div>
              <p className="text-slate-600">Database backups</p>
            </div>
            <div>
              <div className="text-3xl md:text-4xl font-bold text-brand-blue-600 mb-2">Mirrored</div>
              <p className="text-slate-600">Code repository kept in a separate backup repository</p>
            </div>
            <div>
              <div className="text-3xl md:text-4xl font-bold text-brand-blue-600 mb-2">Manual</div>
              <p className="text-slate-600">Documented recovery process, performed by our team</p>
            </div>
          </div>
        </div>
      </section>

      <section className="py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <h2 className="text-3xl font-bold mb-8">What actually protects your data</h2>
          <div className="grid md:grid-cols-3 gap-8">
            <div className="border rounded-lg p-6">
              <Database className="w-8 h-8 text-brand-blue-600 mb-4" />
              <h3 className="font-bold text-lg mb-2">Nightly database backups</h3>
              <p className="text-slate-600">
                The production database is backed up nightly. Point-in-time recovery is not
                enabled, so recovery restores the most recent nightly backup.
              </p>
            </div>
            <div className="border rounded-lg p-6">
              <RefreshCw className="w-8 h-8 text-brand-blue-600 mb-4" />
              <h3 className="font-bold text-lg mb-2">Mirrored code repository</h3>
              <p className="text-slate-600">
                The full application code is mirrored to a separate backup repository, so the
                platform can be rebuilt and redeployed from source even if the primary repository
                is unavailable.
              </p>
            </div>
            <div className="border rounded-lg p-6">
              <CheckCircle className="w-8 h-8 text-brand-blue-600 mb-4" />
              <h3 className="font-bold text-lg mb-2">Documented manual recovery</h3>
              <p className="text-slate-600">
                Recovery is a manual, documented process: restore the database from the latest
                nightly backup, redeploy the application from the mirrored code on Google Cloud,
                and verify the services are serving before reopening access.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="py-20 bg-slate-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <h2 className="text-3xl font-bold mb-8">What happens if the system goes down?</h2>
          <div className="max-w-3xl space-y-4 text-slate-700 leading-relaxed">
            <p>
              Our services run on Google Cloud. If a service fails, our team is alerted through
              platform monitoring, diagnoses the failure, and restores service — by restarting or
              redeploying the affected service, or, in a data-loss scenario, by restoring the most
              recent nightly database backup.
            </p>
            <p>
              Because backups are nightly, a restore can lose up to a day of changes made after the
              last backup. Recovery time depends on the size of the failure and is measured in
              hours, not minutes. We do not operate a second live site, automatic traffic
              rerouting, or real-time data replication, and we do not offer a contractual uptime
              SLA or service credits.
            </p>
            <p>
              During a significant outage we communicate with affected customers by email as we
              have updates.
            </p>
          </div>
        </div>
      </section>

      <section className="py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <h2 className="text-3xl font-bold mb-8">Questions about our infrastructure?</h2>
          <p className="text-slate-700 max-w-3xl leading-relaxed mb-6">
            Contact us and we will describe our current backup and recovery arrangements in
            detail. If our protections change — for example, if point-in-time recovery or
            automated failover is added — this page will be updated to match what is actually in
            place.
          </p>
          <p className="flex items-center gap-2 text-slate-700">
            <Mail className="w-5 h-5" /> support@elevateforhumanity.org
          </p>
        </div>
      </section>
    </div>
  );
}
