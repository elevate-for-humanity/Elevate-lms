import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { HVAC_COURSE_ID, HVAC_WORKBOOK_SLUG } from '@/lib/lms/hvac-workbook-contract';
import HvacClassroomPlayer from '@/components/lms/HvacClassroomPlayer';
import { HVAC_TEACHING_PATH, loadHvacTeachingPlaylist, requireHvacTeachingAccess } from '@/lib/lms/hvac-teaching-presentation';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'HVAC Classroom Presentation', robots: { index: false, follow: false } };

export default async function HvacClassroomPage() {
  const access = await requireHvacTeachingAccess();
  if (access.status === 'signed_out') redirect(`/login?next=${HVAC_TEACHING_PATH}`);

  if (access.status !== 'authorized') return (
    <main className="mx-auto max-w-3xl space-y-4 px-4 py-12">
      <h1 className="text-3xl font-bold">HVAC Classroom Presentation</h1>
      <p role="status">{access.status === 'unavailable'
        ? 'Teaching access could not be verified. Try again or contact Elevate.'
        : 'An active teaching assignment and signed, current HVAC instructor license are required.'}</p>
      <Link href="/lms/support" className="font-bold text-blue-800 underline">Contact Elevate support</Link>
    </main>
  );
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
            <Link href={`/workbooks/${HVAC_WORKBOOK_SLUG}`}>Open the full HVAC workbook</Link>
          </nav>
        )}
      </header>
      <HvacClassroomPlayer lessons={lessons} mediaPath={HVAC_TEACHING_PATH + '/media'} />
    </main>
  );
}
