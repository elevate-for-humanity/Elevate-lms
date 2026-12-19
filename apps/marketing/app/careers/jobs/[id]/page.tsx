import Link from 'next/link';
import { notFound } from 'next/navigation';
import { formatSalary, getJobById, jobTypeLabel } from '@/lib/data/jobs';
import { siteUrls } from '@/lib/utils/site-urls';

export const dynamic = 'force-dynamic';

export default async function PublicJobDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const job = await getJobById(id).catch(() => null);
  if (!job) notFound();
  const expired = job.application_deadline ? new Date(job.application_deadline) < new Date() : false;

  return (
    <main className="min-h-screen bg-white px-4 py-10">
      <div className="mx-auto max-w-4xl">
        <Link href="/jobs" className="text-sm font-semibold text-brand-blue-700 underline">← Back to job board</Link>
        <article className="mt-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-3xl font-bold text-slate-900">{job.title}</h1>
          <p className="mt-3 text-slate-700">
            {[job.location, job.remote_allowed ? 'Remote OK' : null, jobTypeLabel(job.job_type ?? job.employment_type), formatSalary(job)]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {job.experience_level && <p className="mt-2 text-sm text-slate-600">Experience: {job.experience_level}</p>}
          {job.application_deadline && (
            <p className="mt-2 text-sm text-slate-600">
              {expired ? 'Applications closed' : `Apply by ${new Date(job.application_deadline).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`}
            </p>
          )}
          {job.description && (
            <section className="mt-6">
              <h2 className="text-lg font-bold text-slate-900">About the role</h2>
              <p className="mt-2 whitespace-pre-wrap leading-7 text-slate-700">{job.description}</p>
            </section>
          )}
          {job.requirements && (
            <section className="mt-6">
              <h2 className="text-lg font-bold text-slate-900">Requirements</h2>
              <p className="mt-2 whitespace-pre-wrap leading-7 text-slate-700">{job.requirements}</p>
            </section>
          )}
          {job.skills_required?.length ? (
            <section className="mt-6">
              <h2 className="text-lg font-bold text-slate-900">Skills</h2>
              <ul className="mt-2 flex flex-wrap gap-2">
                {job.skills_required.map((skill) => (
                  <li key={skill} className="rounded-full bg-slate-100 px-3 py-1 text-sm text-slate-700">{skill}</li>
                ))}
              </ul>
            </section>
          ) : null}
          {!expired && (
            <a
              href={`${siteUrls.lms}/lms/jobs/${job.id}`}
              className="mt-8 inline-flex min-h-11 items-center rounded-lg bg-brand-blue-600 px-5 py-3 font-semibold text-white hover:bg-brand-blue-700"
            >
              Apply in the student portal
            </a>
          )}
        </article>
      </div>
    </main>
  );
}
