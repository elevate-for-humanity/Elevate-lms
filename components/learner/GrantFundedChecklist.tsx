import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { JOB_READY_MODULES } from '@/lib/career/job-ready';
import {
  countCompletedGrantModules,
  grantExamUploadStatus,
  isConfirmedGrantEnrollment,
} from '@/lib/learner/grant-funded-checklist';

const linkClass = 'inline-flex min-h-11 items-center font-bold text-blue-800 underline';
const CredentialStatus = {
  approved: 'Upload approved',
  pending: 'Submitted for review',
  rejected: 'Needs resubmission',
  not_submitted: 'Not submitted yet',
} as const;

/** Read only the authenticated learner's evidence. Never accepts a preview subject ID. */
export async function GrantFundedChecklist({
  orientationHref,
}: {
  orientationHref: '/lms/orientation' | '/apprentice/orientation';
}) {
  const auth = await createClient();
  const { data: { user }, error: authError } = await auth.auth.getUser();
  if (!user || authError) return null;
  const db = await requireAdminClient();
  const { data: enrollments, error: enrollmentError } = await db
    .from('program_enrollments')
    .select('id,program_id,program_slug,title,funding_source,funding_status,funding_verified,status,enrollment_state,revoked_at,suspended_at,cancelled_at,refunded_at')
    .or(`user_id.eq.${user.id},student_id.eq.${user.id}`)
    .eq('funding_verified', true)
    .is('revoked_at', null);
  if (enrollmentError) {
    return <p role="status" className="rounded-xl border border-slate-200 p-4 text-sm">
      We couldn’t check whether a grant-funded checklist applies. Refresh to try again.
    </p>;
  }

  const eligible = (enrollments ?? []).filter(isConfirmedGrantEnrollment);
  if (!eligible.length) return null;
  const programs = [...new Map(
    eligible.map((row) => [row.program_id ?? row.id, row]),
  ).values()];
  const programIds = programs.flatMap((row) => row.program_id ? [row.program_id] : []);
  const moduleIds = JOB_READY_MODULES.map((module) => module.id);
  const [modules, resume, exams] = await Promise.all([
    db.from('scorm_enrollments').select('scorm_package_id,status')
      .eq('user_id', user.id).in('scorm_package_id', moduleIds),
    db.from('resumes').select('id', { count: 'exact', head: true })
      .eq('user_id', user.id).not('resume_data', 'is', null),
    programIds.length
      ? db.from('student_credential_uploads').select('program_id,upload_type,verification_status')
          .eq('user_id', user.id).in('program_id', programIds).eq('upload_type', 'exam_result')
      : Promise.resolve({ data: [], error: null }),
  ]);
  const completedModules = countCompletedGrantModules(moduleIds, modules.data ?? []);

  return (
    <>
    <section aria-labelledby="grant-funded-checklist" className="space-y-4 rounded-3xl border border-blue-200 bg-blue-50 p-5 sm:p-7">
      <div>
        {/* No funding framing on student surfaces (owner directive,
            Dec 14, 2026): these are training and career steps; how the
            training is funded is a staff-side record and is never
            displayed to the learner. */}
        <h2 id="grant-funded-checklist" className="mt-1 text-2xl font-black text-slate-950">
          Orientation and career checklist
        </h2>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-700">
          Review these steps during orientation. You can keep working on your course while you complete them.
        </p>
        <Link href={orientationHref} className={linkClass}>Review program orientation</Link>
      </div>
      <ol className="grid gap-3 lg:grid-cols-2">
        <li className="rounded-2xl border border-blue-100 bg-white p-4">
          <h3 className="font-bold text-slate-950">1. Complete Job Ready Indy</h3>
          <p className="mt-1 text-sm text-slate-700">Start during orientation. Complete the introduction and all six skills modules.</p>
          <p className="mt-2 text-sm font-semibold text-slate-950">
            {modules.error ? 'Saved progress unavailable'
              : completedModules === moduleIds.length ? `Complete: ${completedModules} of ${moduleIds.length} modules`
                : `${completedModules} of ${moduleIds.length} modules complete`}
          </p>
          <Link href="/lms/career/job-ready" className={linkClass}>Open Job Ready Indy</Link>
        </li>
        <li className="rounded-2xl border border-blue-100 bg-white p-4">
          <h3 className="font-bold text-slate-950">2. Upload your exam result or earned credential</h3>
          <p className="mt-1 text-sm text-slate-700">
            Submit your result or credential once you receive it. Choose the exam result or earned credential option, not a prerequisite.
          </p>
          <ul className="mt-2 space-y-1 text-sm text-slate-950">
            {programs.map((program) => (
              <li key={program.id}>
                <strong>{program.title || program.program_slug || 'Your program'}:</strong>{' '}
                {exams.error ? 'Submission status unavailable'
                  : !program.program_id ? 'Ask learner support to confirm your program record'
                    : CredentialStatus[grantExamUploadStatus(program.program_id, exams.data ?? [])]}
              </li>
            ))}
          </ul>
          <Link href="/lms/certification/upload" className={linkClass}>Open credential upload</Link>
        </li>
      </ol>
    </section>
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <h3 className="font-bold text-slate-950">Optional career tool: Save your résumé</h3>
      <p className="mt-1 text-sm text-slate-700">Resume Builder is optional. It is not required for your training. If you want help presenting your experience when you apply for jobs, build and save your résumé during training, then update it before applying.</p>
      <p className="mt-2 text-sm font-semibold text-slate-950">
        {resume.error || resume.count == null ? 'Saved résumé status unavailable'
          : resume.count > 0 ? 'Saved in Resume Builder' : 'Not saved in Resume Builder yet'}
      </p>
      <Link href="/lms/resume-builder" className={linkClass}>Open Resume Builder</Link>
    </div>
    </>
  );
}
