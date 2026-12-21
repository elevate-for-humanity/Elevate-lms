import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { formatSalary, getJobById, jobTypeLabel } from '@/lib/data/jobs';
import { JobApplyForm } from './JobApplyForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Job Details | Elevate LMS', robots: { index: false, follow: false } };

export default async function LearnerJobDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { user } = await getVerifiedUser(supabase);
  if (!user) redirect(`/login?redirect=${encodeURIComponent(`/lms/jobs/${id}`)}`);
  const job = await getJobById(id).catch(() => null);
  if (!job) notFound();
  const expired = job.application_deadline ? new Date(job.application_deadline) < new Date() : false;
  const { data: applications } = await supabase
    .from('job_applications')
    .select('id,status,applied_at')
    .eq('student_id', user.id)
    .eq('job_posting_id', job.id)
    .limit(1);
  const application = applications?.[0];

  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      <Link href="/lms/jobs" className="text-sm font-semibold text-brand-blue-700 underline">← Back to jobs</Link>
      <article className="mt-4 rounded-2xl border border-slate-200 bg-white p-6">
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
      </article>
      {application ? (
        <p role="status" className="mt-6 rounded-2xl border border-green-200 bg-green-50 p-5 text-green-900">
          You applied for this position{application.applied_at ? ` on ${new Date(application.applied_at).toLocaleDateString('en-US')}` : ''}. Status: {application.status || 'submitted'}.
        </p>
      ) : expired ? (
        <p role="status" className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 text-slate-700">
          Applications for this position are closed.
        </p>
      ) : (
        <JobApplyForm jobId={job.id} userId={user.id} />
      )}
    </main>
  );
}
