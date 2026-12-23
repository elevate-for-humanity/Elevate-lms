import { Metadata } from 'next';
import Link from 'next/link';
import { getAdminClient } from '@/lib/supabase/admin';
import PictureFirstPageHero from '@/components/site/PictureFirstPageHero';

export const metadata: Metadata = {
  title: 'Employer Directory | Elevate for Humanity',
  description: 'Directory of Elevate for Humanity\u2019s approved employer partners with their current job openings, plus the federal government job feed from USAJobs.',
  alternates: { canonical: 'https://www.elevateforhumanity.org/employers/directory' },
};

export const dynamic = 'force-dynamic';

interface EmployerRow {
  id: string;
  business_name: string | null;
  company_name: string | null;
  industry: string | null;
  city: string | null;
  state: string | null;
  description: string | null;
  website_url: string | null;
  website: string | null;
  is_hiring: boolean | null;
  accepts_apprentices: boolean | null;
  accepts_ojt: boolean | null;
}

interface PostingRow {
  id: string;
  employer_id: string | null;
  title: string;
  location: string | null;
  salary_range: string | null;
  salary_min: number | null;
  salary_max: number | null;
  job_type: string | null;
  employment_type: string | null;
  created_at: string;
}

interface GovFeedRow {
  id: string;
  title: string;
  organization: string | null;
  location: string | null;
  salary_range: string | null;
  job_type: string | null;
  application_url: string | null;
  posted_at: string | null;
  closes_at: string | null;
}

function formatDate(value: string | null): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function postingSalary(p: PostingRow): string | null {
  if (p.salary_range) return p.salary_range;
  if (p.salary_min && p.salary_max) return `$${p.salary_min.toLocaleString()} \u2013 $${p.salary_max.toLocaleString()}`;
  if (p.salary_min) return `From $${p.salary_min.toLocaleString()}`;
  if (p.salary_max) return `Up to $${p.salary_max.toLocaleString()}`;
  return null;
}

function typeLabel(value: string | null): string | null {
  if (!value) return null;
  const map: Record<string, string> = {
    full_time: 'Full-time',
    part_time: 'Part-time',
    contract: 'Contract',
    temporary: 'Temporary',
    internship: 'Internship',
  };
  return map[value] ?? value.replace(/_/g, ' ');
}

export default async function EmployerDirectoryPage() {
  const db = await getAdminClient();
  const nowIso = new Date().toISOString();

  const employersResult = db
    ? await db
        .from('employers')
        .select('id,business_name,company_name,industry,city,state,description,website_url,website,is_hiring,accepts_apprentices,accepts_ojt')
        .eq('approved', true)
        .order('business_name')
        .limit(100)
    : { data: null, error: new Error('Directory data is unavailable') };
  const employers = (employersResult.data ?? []) as EmployerRow[];
  const employerIds = employers.map((e) => e.id);

  let postings: PostingRow[] = [];
  let postingsError = false;
  if (db && employerIds.length > 0) {
    const postingsResult = await db
      .from('job_postings')
      .select('id,employer_id,title,location,salary_range,salary_min,salary_max,job_type,employment_type,created_at')
      .eq('status', 'active')
      .in('employer_id', employerIds)
      .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
      .order('created_at', { ascending: false })
      .limit(200);
    if (postingsResult.error) postingsError = true;
    postings = (postingsResult.data ?? []) as PostingRow[];
  }
  const postingsByEmployer = new Map<string, PostingRow[]>();
  for (const posting of postings) {
    if (!posting.employer_id) continue;
    const list = postingsByEmployer.get(posting.employer_id) ?? [];
    list.push(posting);
    postingsByEmployer.set(posting.employer_id, list);
  }

  let govJobs: GovFeedRow[] = [];
  let govOpenCount = 0;
  let govLatestImport: string | null = null;
  if (db) {
    const [govRowsResult, govCountResult, govLatestResult] = await Promise.all([
      db
        .from('government_job_feed')
        .select('id,title,organization,location,salary_range,job_type,application_url,posted_at,closes_at')
        .gt('closes_at', nowIso)
        .order('posted_at', { ascending: false })
        .limit(10),
      db.from('government_job_feed').select('id', { count: 'exact', head: true }).gt('closes_at', nowIso),
      db.from('government_job_feed').select('imported_at').order('imported_at', { ascending: false }).limit(1),
    ]);
    govJobs = (govRowsResult.data ?? []) as GovFeedRow[];
    govOpenCount = govCountResult.count ?? 0;
    const latest = (govLatestResult.data ?? []) as Array<{ imported_at: string | null }>;
    govLatestImport = latest[0]?.imported_at ?? null;
  }

  const employerCategories = [
    { title: 'Healthcare Employers', description: 'Healthcare organizations, clinics, pharmacies, home-care providers, and related employers.', href: '/workforce-board/employment?industry=healthcare' },
    { title: 'Skilled Trades Employers', description: 'HVAC, construction, maintenance, electrical, plumbing, and related trade employers.', href: '/workforce-board/employment?industry=skilled-trades' },
    { title: 'Transportation Employers', description: 'CDL, logistics, warehouse, distribution, and transportation employers.', href: '/workforce-board/employment?industry=transportation' },
  ];

  return (
    <div className="min-h-screen bg-white">
      <PictureFirstPageHero
        image="/hero-images/employer-new-hero.webp"
        alt="Employers and workforce partners connecting with trained candidates"
        eyebrow="Employer Connections"
        title="Employer Directory"
        description="Browse Elevate’s approved employer partners and their current openings, search the federal government job feed, or apply to join the employer network."
        actions={(
          <>
            <Link href="#participating-employers" className="inline-flex items-center rounded-lg bg-brand-red-600 px-7 py-3 font-bold text-white transition-colors hover:bg-brand-red-700">Browse Employers</Link>
            <Link href="/apply/employer" className="inline-flex items-center rounded-lg border-2 border-slate-300 bg-white px-7 py-3 font-bold text-slate-900 transition-colors hover:border-slate-500">Become an Employer Partner</Link>
          </>
        )}
      />

      <section id="participating-employers" className="mx-auto max-w-5xl space-y-6 px-4 py-12">
        <h2 className="text-2xl font-bold">Participating Employers</h2>
        <p className="max-w-3xl text-slate-700">Every employer listed here has been reviewed and approved by Elevate. Openings shown under each employer are that employer’s own live postings on the platform.</p>
        {employersResult.error ? (
          <p>Employer listings could not be loaded. Please try again shortly.</p>
        ) : employers.length === 0 ? (
          <p>No approved employers are listed yet. Businesses can apply to join and submit jobs after approval.</p>
        ) : (
          <div className="space-y-6">
            {employers.map((employer) => {
              const name = employer.company_name || employer.business_name || 'Employer';
              const place = [employer.city, employer.state].filter(Boolean).join(', ');
              const meta = [employer.industry, place].filter(Boolean).join(' \u00b7 ');
              const facts = [
                employer.is_hiring ? 'Currently hiring' : null,
                employer.accepts_apprentices ? 'Accepts apprentices' : null,
                employer.accepts_ojt ? 'Offers on-the-job training placements' : null,
              ].filter(Boolean) as string[];
              const website = employer.website_url || employer.website;
              const openings = postingsByEmployer.get(employer.id) ?? [];
              return (
                <article key={employer.id} className="rounded-xl border border-slate-200 p-6">
                  <h3 className="text-xl font-bold">{name}</h3>
                  {meta && <p className="mt-2 text-slate-600">{meta}</p>}
                  {employer.description && <p className="mt-3 leading-7 text-slate-800">{employer.description}</p>}
                  {facts.length > 0 && <p className="mt-3 text-sm font-medium text-slate-700">{facts.join(' \u00b7 ')}</p>}
                  {website && (
                    <p className="mt-3">
                      <a href={website} target="_blank" rel="noopener noreferrer" className="font-bold text-brand-blue-700 hover:underline">Visit website</a>
                    </p>
                  )}
                  <h4 className="mt-6 text-base font-bold">Current openings at {name}</h4>
                  {postingsError ? (
                    <p className="mt-2 text-slate-600">Openings could not be loaded. Please try again shortly.</p>
                  ) : openings.length === 0 ? (
                    <p className="mt-2 text-slate-600">No openings posted right now. New postings appear here as soon as this employer publishes them.</p>
                  ) : (
                    <ul className="mt-3 divide-y divide-slate-100">
                      {openings.map((posting) => {
                        const salary = postingSalary(posting);
                        const kind = typeLabel(posting.job_type) || typeLabel(posting.employment_type);
                        const line = [posting.location, kind, salary].filter(Boolean).join(' \u00b7 ');
                        return (
                          <li key={posting.id} className="py-3">
                            <Link href={`/careers/jobs/${posting.id}`} className="font-bold text-brand-blue-700 hover:underline">{posting.title}</Link>
                            {line && <p className="mt-1 text-sm text-slate-600">{line}</p>}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </article>
              );
            })}
          </div>
        )}
        <Link href="/employers/post-job" className="inline-flex rounded-lg bg-brand-blue-700 px-6 py-3 font-bold text-white">Post a Job</Link>
      </section>

      <section className="mx-auto max-w-5xl space-y-6 px-4 py-12">
        <h2 className="text-2xl font-bold">Government Job Feed</h2>
        <p className="max-w-3xl text-slate-700">
          Federal openings imported from USAJobs.gov{govOpenCount > 0 ? <>, currently listing {govOpenCount} open positions</> : null}
          {govLatestImport && formatDate(govLatestImport) ? <> (feed updated {formatDate(govLatestImport)})</> : null}.
          These positions are with federal agencies, not with the employers above; apply through the USAJobs listing.
        </p>
        {govJobs.length === 0 ? (
          <p className="text-slate-600">No federal openings are currently open in the feed. Check the <Link href="/jobs" className="font-bold text-brand-blue-700 hover:underline">full job board</Link> for employer postings.</p>
        ) : (
          <>
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 px-6">
              {govJobs.map((job) => {
                const closes = formatDate(job.closes_at);
                const line = [job.organization, job.location, job.salary_range, closes ? `Closes ${closes}` : null].filter(Boolean).join(' \u00b7 ');
                return (
                  <li key={job.id} className="py-4">
                    {job.application_url ? (
                      <a href={job.application_url} target="_blank" rel="noopener noreferrer" className="font-bold text-brand-blue-700 hover:underline">{job.title}</a>
                    ) : (
                      <span className="font-bold">{job.title}</span>
                    )}
                    {line && <p className="mt-1 text-sm text-slate-600">{line}</p>}
                  </li>
                );
              })}
            </ul>
            <Link href="/jobs" className="inline-flex font-bold text-brand-blue-700 hover:underline">Browse the full job board</Link>
          </>
        )}
      </section>

      <section className="mx-auto max-w-5xl space-y-6 px-4 py-12">
        <h2 className="text-2xl font-bold">Browse by Employer Type</h2>
        <p className="max-w-3xl text-slate-700">Openings on the employment board, grouped by the kind of employer hiring.</p>
        <div className="grid gap-6 md:grid-cols-3">
          {employerCategories.map((category) => (
            <Link key={category.title} href={category.href} className="rounded-xl border border-slate-200 p-6 transition-colors hover:border-slate-400">
              <h3 className="text-lg font-bold">{category.title}</h3>
              <p className="mt-2 text-sm leading-6 text-slate-700">{category.description}</p>
              <span className="mt-4 inline-block text-sm font-bold text-brand-blue-700">Open</span>
            </Link>
          ))}
        </div>
        <p className="text-slate-700">
          Apprenticeship host shops are a separate network from the employers in this directory.{' '}
          <Link href="/partners/host-shops" className="font-bold text-brand-blue-700 hover:underline">See the Host Shop Network</Link>
        </p>
      </section>

      <section className="mx-auto max-w-5xl px-4 pb-16">
        <div className="grid gap-6 md:grid-cols-2">
          <div className="rounded-xl border border-slate-200 p-7">
            <h2 className="text-xl font-bold">Hiring?</h2>
            <p className="mt-3 leading-7 text-slate-700">Submit the employer partnership application so the workforce team can review your organization and hiring needs. Approved employers are listed in this directory and can post openings.</p>
            <Link href="/apply/employer" className="mt-5 inline-flex font-bold text-brand-blue-700 hover:underline">Employer Application</Link>
          </div>
          <div className="rounded-xl border border-slate-200 p-7">
            <h2 className="text-xl font-bold">Want to host an apprentice?</h2>
            <p className="mt-3 leading-7 text-slate-700">Host shops are not listed as employers in this directory. Businesses that want to train apprentices at their own shop complete the Host Site compliance application instead.</p>
            <Link href="/partners/host-shop/apply" className="mt-5 inline-flex font-bold text-brand-blue-700 hover:underline">Host Site Application</Link>
          </div>
        </div>
      </section>
    </div>
  );
}
