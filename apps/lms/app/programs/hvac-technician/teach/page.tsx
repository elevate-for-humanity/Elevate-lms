import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { HVAC_COURSE_ID, HVAC_WORKBOOK_SLUG } from '@/lib/lms/hvac-workbook-contract';
import HvacSimulationReview from '@/components/lms/HvacSimulationReview';
import { HvacPracticalReviews } from '@/components/lms/HvacPracticalWork';
import HvacClassroomPlayer from '@/components/lms/HvacClassroomPlayer';
import InstructorCurriculumIpAgreementPage from '@/apps/marketing/app/legal/instructor-curriculum-ip-agreement/page';
import { HVAC_TEACHING_AGREEMENT, HVAC_TEACHING_PATH, loadHvacTeachingPlaylist, requireHvacTeachingAccess } from '@/lib/lms/hvac-teaching-presentation';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'HVAC Classroom Presentation', robots: { index: false, follow: false } };

export default async function HvacClassroomPage({searchParams}: {searchParams:Promise<{view?:string; simulationPage?:string}>} = {searchParams:Promise.resolve({})}) {
  const { view, simulationPage } = await searchParams;
  const access = await requireHvacTeachingAccess({ offerSigning: true });
  if (access.status === 'signed_out') {
    const next = view === 'agreement' || view === 'reviews'
      ? encodeURIComponent(HVAC_TEACHING_PATH + '?view=' + view) : HVAC_TEACHING_PATH;
    redirect('/login?next=' + next);
  }
  if (access.status === 'agreement_required' && view === 'agreement') {
    // Reuse the published document and existing signing action on the LMS host.
    return InstructorCurriculumIpAgreementPage();
  }

  if (access.status !== 'authorized') return (
    <main className="mx-auto max-w-3xl space-y-4 px-4 py-12">
      <h1 className="text-3xl font-bold">HVAC Classroom Presentation</h1>
      <p role="status">{access.status === 'unavailable'
        ? 'Teaching access could not be verified. Try again or contact Elevate.'
        : 'An active teaching assignment and signed, current HVAC instructor license are required.'}</p>
      {access.status === 'agreement_required' && (
        <p>
          <Link href={HVAC_TEACHING_AGREEMENT} className="inline-flex min-h-11 items-center rounded-lg bg-blue-800 px-4 font-bold text-white">
            Review and sign the instructor license agreement
          </Link>
        </p>
      )}
      <Link href="/lms/support" className="font-bold text-blue-800 underline">Contact Elevate support</Link>
    </main>
  );
  if (access.courseId === HVAC_COURSE_ID && view === 'reviews') {
    // Use the same authorization decision as the queue. A primary profile
    // title alone cannot establish or rule out an assigned instructor role.
    const permission = await access.db.rpc('hvac_workbook_attempts', {
      p_actor: access.userId, p_action: 'can_review', p_data: {},
    });
    return <main className="mx-auto max-w-5xl px-4 py-10">
      <Link href={HVAC_TEACHING_PATH} className="font-bold text-blue-800 underline">Return to classroom presentation</Link>
      <h1 className="my-5 text-3xl font-bold">Private instructor review</h1>
      {!permission.error && permission.data===true ? <HvacPracticalReviews/> :
        <p>Written approvals require a designated instructor. Your teaching view includes assigned simulation evidence.</p>}
      <HvacSimulationReview page={simulationPage}/>
    </main>;
  }
  const lessons = await loadHvacTeachingPlaylist(access);

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-10 sm:px-6">
      <header>
        <p className="text-sm font-semibold text-blue-900">Instructor classroom view</p>
        <h1 className="mt-1 text-3xl font-bold">HVAC Classroom Presentation</h1>
        <p className="mt-2 text-sm text-slate-700">Play published lesson videos in course order. This teaching view does not show quizzes or update learner progress.</p>
        {access.courseId === HVAC_COURSE_ID && (
          <nav className="flex flex-wrap gap-4 font-bold text-blue-800 underline" aria-label="HVAC teaching materials">
            <Link href={`/lms/courses/${access.courseId}`}>View full course and lessons</Link>
            <Link href={HVAC_TEACHING_PATH+'?view=reviews'}>Private reviews · exit screen sharing first</Link>
            <Link href={`/workbooks/${HVAC_WORKBOOK_SLUG}`}>Open the full HVAC workbook</Link>
          </nav>
        )}
      </header>
      <HvacClassroomPlayer lessons={lessons} mediaPath={HVAC_TEACHING_PATH + '/media'} />
    </main>
  );
}
