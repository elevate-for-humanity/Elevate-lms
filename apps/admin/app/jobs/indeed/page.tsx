import { Metadata } from 'next';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getIndeedEmployerConfig, INDEED_EMPLOYER_HOME_URL, INDEED_POST_JOB_URL } from '@/lib/jobs/indeed-config';
import IndeedJobsClient, { type IndeedPosting } from './IndeedJobsClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Indeed Job Postings | Admin | Elevate For Humanity',
  description: 'Post and track our own company jobs on Indeed.',
};

export default async function IndeedJobsPage() {
  await requireRole(['admin', 'staff']);
  const config = await getIndeedEmployerConfig();
  const db = await requireAdminClient();

  let postings: IndeedPosting[] = [];
  let registerUnavailable = false;
  const { data, error } = await db
    .from('indeed_job_postings')
    .select('id, slug, title, company, location, pay, schedule, description, status, indeed_url, starts_on, created_at, updated_at')
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) {
    registerUnavailable = true;
  } else {
    postings = (data ?? []) as IndeedPosting[];
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-7xl px-4 py-10">
        <Breadcrumbs
          items={[
            { label: 'Admin', href: '/' },
            { label: 'Jobs', href: '/jobs' },
            { label: 'Indeed Job Postings' },
          ]}
        />
        <h1 className="mt-6 text-3xl font-bold text-slate-900">Indeed Job Postings</h1>
        <p className="mt-2 max-w-2xl text-slate-600">
          Our own company hiring on Indeed — starting with 2Exclusive Platinum Cleaning. Indeed
          does not offer a posting API for this account tier, so each posting is created inside
          the Indeed employer account; this page tracks every posting, links to it once it is
          live, and never marks a posting live without its real Indeed URL.
        </p>
        <div className="mt-8">
          <IndeedJobsClient
            accountReady={config.ready}
            accountEmail={config.ready ? config.employerEmail.value : null}
            postJobUrl={INDEED_POST_JOB_URL}
            employerHomeUrl={INDEED_EMPLOYER_HOME_URL}
            initialPostings={postings}
            registerUnavailable={registerUnavailable}
          />
        </div>
      </div>
    </div>
  );
}
