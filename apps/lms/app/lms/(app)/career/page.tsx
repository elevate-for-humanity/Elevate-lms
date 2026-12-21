import { CareerPlan } from '@/components/career/CareerPlan';
import { loadCareerPlan } from '@/lib/career/plan';
import { resumeHasContent } from '@/lib/career/resume-import';
import { createClient } from '@/lib/supabase/server';
import { CareerOnboarding } from '@/components/career/CareerOnboarding';
import Link from 'next/link';
import { requireRole } from '@/lib/auth/require-role';
import { getLearnerCareerMatches } from '@/lib/learner/career-matches';
import JobCard from '@/components/jobs/JobCard';
import CareerOneStopAttribution from '@/components/careers/CareerOneStopAttribution';
import { ParisCareerGuide, type CareerStep } from '@/components/career/ParisCareerGuide';

export const dynamic = 'force-dynamic';
export default async function CareerPage({ searchParams }: { searchParams?: Promise<{ zip?: string }> } = {}) {
  const requestedZip = (await searchParams)?.zip ?? '';
  const zip = /^\d{5}$/.test(requestedZip) ? requestedZip : '';
  const { user } = await requireRole([
    'student',
    'learner',
    'apprentice',
    'barber_apprentice',
    'cosmetology_apprentice',
    'admin',
    'staff',
  ]);
  const db = await createClient();
  const [matches, plan, credential, resume] = await Promise.all([
    getLearnerCareerMatches(user.id, 8, zip),
    loadCareerPlan(db, user.id),
    db.from('student_credential_uploads').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
    db.from('resumes').select('id,resume_data').eq('user_id', user.id).limit(1).maybeSingle(),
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
      <form method="get" className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-5">
        <div>
          <label htmlFor="zip" className="block text-sm font-black text-slate-900">Your zip code</label>
          <input id="zip" name="zip" inputMode="numeric" pattern="[0-9]{5}" maxLength={5} defaultValue={zip} placeholder="46204" className="mt-1 min-h-12 w-36 rounded-xl border border-slate-300 px-3 text-slate-950" />
        </div>
        <button type="submit" className="min-h-12 rounded-xl bg-blue-700 px-5 font-black text-white">Find local jobs</button>
        <p className="text-sm text-slate-600">{zip ? `Showing jobs near ${zip} first.` : 'Type your zip code so PARIS pulls jobs near you first.'}</p>
      </form>
      <CareerPlan plan={plan} />
      <CareerOnboarding />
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
            New opportunities are added regularly. Career support remains available.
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

