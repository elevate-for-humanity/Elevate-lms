import { careerReadContext } from '@/lib/career/read-context';
import { CareerSearchForm } from '@/components/career/CareerSearchForm';
import { readCareerSearchFilters } from '@/lib/careers/job-feed-filters';
import { CareerPlan } from '@/components/career/CareerPlan';
import { loadCareerPlan } from '@/lib/career/plan';
import { resumeHasContent } from '@/lib/career/resume-import';
import { CareerOnboarding } from '@/components/career/CareerOnboarding';
import Link from 'next/link';
import { getLearnerCareerMatches } from '@/lib/learner/career-matches';
import JobCard from '@/components/jobs/JobCard';
import CareerOneStopAttribution from '@/components/careers/CareerOneStopAttribution';
import { ParisCareerGuide, type CareerStep } from '@/components/career/ParisCareerGuide';

export const dynamic = 'force-dynamic';
export default async function CareerPage({ searchParams }: { searchParams?: Promise<Record<string, string | undefined>> } = {}) {
  const params = await searchParams ?? {};
  const filters = readCareerSearchFilters({ ...params, location: params.location || params.zip });
  const zip = filters.location;
  const { userId, db, previewing } = await careerReadContext();
  const [matches, plan, credential, resume] = await Promise.all([
    getLearnerCareerMatches(userId, 24, zip, filters),
    loadCareerPlan(db, userId),
    db.from('student_credential_uploads').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    db.from('resumes').select('id,resume_data').eq('user_id', userId).limit(1).maybeSingle(),
  ]);
  const done: CareerStep[] = [];
  if (!credential.error && credential.count) done.push('credential');
  if (!resume.error && resumeHasContent(resume.data?.resume_data)) done.push('resume');
  if (zip) done.push('zip');
  const progressUnavailable = Boolean(credential.error || resume.error);
  const current: CareerStep = progressUnavailable
    ? 'jobs'
    : !done.includes('credential') ? 'credential'
    : !done.includes('resume') ? 'resume'
    : !zip ? 'zip'
    : 'apply';
  return (
    <main className="mx-auto w-full min-w-0 max-w-5xl space-y-6 px-4 pb-24 pt-6 sm:px-6">
      <div>
        <p className="text-xs font-black uppercase tracking-widest text-blue-700">
          Personalized career feed
        </p>
        <h1 className="mt-2 text-3xl font-black">Career Services</h1>
        <p className="mt-2 text-slate-700">
          Job opportunities, placement support, and practical next steps for your career.
        </p>
      </div>
      <ParisCareerGuide
        current={current}
        done={done}
        linkToCurrent={current === 'credential' || current === 'resume'}
      />
      {progressUnavailable && (
        <p role="status" className="text-sm text-slate-700">
          Some career progress could not be checked. You can still browse openings below.
        </p>
      )}
      <CareerSearchForm filters={filters} />
      {previewing ? <p role="status">Read-only learner support preview. Uploading, saving and applications remain disabled here.</p> : null}
      <CareerPlan plan={plan} readOnly={previewing} />
      {!previewing && <CareerOnboarding />}
      <Link
        href="/lms/certification/upload"
        className="inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-blue-700 px-5 py-3 text-center font-black text-white sm:w-auto"
      >
        Upload your earned credentials
      </Link>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        {matches.map(({ job, reasons, missingCredentials, eligibility, applyUrl, source }) => (
          <div key={JSON.stringify([source, job.id])} className="min-w-0 space-y-2">
            <JobCard job={job} sourceLabel={source || 'Job opportunity'} showApply href={applyUrl ?? '/lms/placement'} />
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">
              {eligibility === 'credential_match'
                ? 'Verified credential match'
                : 'Opportunity to explore'}
              {reasons.length ? ` · ${reasons.join('; ')}` : ''}
              {missingCredentials.length
                ? ` · Not yet verified: ${missingCredentials.join(', ')}`
                : ''}
              {source ? ` · Jobs sourced by ${source}` : ''}
            </div>
          </div>
        ))}
      </div>
      {matches.length === 0 ? (
        <div className="rounded-2xl border border-dashed p-8 text-center">
          <h2 className="font-black">No current matches</h2>
          <p className="mt-2 text-slate-600">
            {filters.location ? "No current jobs match this location and these filters. Change your search to broaden it." : "Enter your work location to find local opportunities."}
          </p>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Link
          href="/lms/resume-builder"
          className="inline-flex min-h-12 items-center rounded-xl bg-blue-700 px-5 py-3 font-black text-white"
        >
          Open Resume Builder
        </Link>
        <Link
          href="/lms/placement"
          className="inline-flex min-h-12 items-center rounded-xl bg-slate-950 px-5 py-3 font-black text-white"
        >
          Open placement center
        </Link>
        <Link
          href="/lms/certification/upload"
          className="inline-flex min-h-12 items-center rounded-xl border border-slate-300 px-5 py-3 font-black text-slate-900"
        >
          Upload credentials
        </Link>
      </div>
      <CareerOneStopAttribution />
    </main>
  );
}

