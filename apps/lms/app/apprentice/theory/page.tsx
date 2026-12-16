import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { resolvePortalPreviewSubject } from '@/lib/admin/portal-preview';
import { resolveApprenticeshipRuntimeContext } from '@/lib/apprenticeship/runtime-context';
import { courseOverviewPath } from '@/lib/lms/routes';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { loadBarberTheoryGate } from '@/lib/apprenticeship/barber-theory-gate';
import { formatHours } from '@/lib/apprenticeship/hours-summary';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Theory / My Lessons | Apprentice' };

export default async function ApprenticeTheoryPage() {
  const client = await createClient();
  const verifiedSession = await getVerifiedUser(client);
  const user = verifiedSession.user;
  const db = await requireAdminClient();
  const subject = await resolvePortalPreviewSubject(db, user?.id);
  if (!subject.userId) redirect('/login?redirect=/apprentice/theory');
  const runtime = await resolveApprenticeshipRuntimeContext(db, {
    userId: subject.userId,
    requireRegisteredStandard: false,
    previewing: subject.previewing,
  });
  const theoryGate = runtime
    ? await loadBarberTheoryGate(db, { studentId: runtime.studentId, programSlug: runtime.programSlug })
    : null;
  if (theoryGate?.locked) {
    return (
      <main className="mx-auto max-w-3xl space-y-5 p-6">
        <h1 className="text-3xl font-bold">Theory / My Lessons</h1>
        <section role="status" className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-amber-950">
          <p className="text-lg font-bold">
            {formatHours(theoryGate.approvedShopHours)}/{theoryGate.requiredHours} approved shop hours
          </p>
          <p className="mt-2 leading-6">
            Barber theory opens at {theoryGate.requiredHours} approved shop hours. You have{' '}
            {formatHours(theoryGate.remainingHours)} approved hours to go. Keep clocking in at your
            host shop; theory unlocks automatically when your approved hours reach{' '}
            {theoryGate.requiredHours}.
          </p>
        </section>
        <div className="flex flex-wrap gap-3">
          <Link href="/apprentice/hours" className="inline-flex min-h-11 items-center rounded-xl bg-slate-950 px-5 py-3 font-bold text-white">
            View my hours
          </Link>
          <Link href="/apprentice/timeclock" className="inline-flex min-h-11 items-center rounded-xl border border-slate-300 bg-white px-5 py-3 font-bold text-slate-900">
            Open timeclock
          </Link>
          <Link href="/lms/support" className="inline-flex min-h-11 items-center rounded-xl border border-slate-300 bg-white px-5 py-3 font-bold text-slate-900">
            Get help
          </Link>
        </div>
      </main>
    );
  }
  if (runtime?.enrollment.course_id) {
    // A learner portal route must never hand a student (or an administrator
    // previewing one) off to the Admin host. Landing on
    // admin.elevateforhumanity.org from a learner surface reads as a permission
    // error and loses the learner's place. Course Builder owns its own preview
    // entry point, so this page always stays inside the LMS; the course layout
    // already renders the read-only administrator preview in place.
    redirect(courseOverviewPath(runtime.enrollment.course_id));
  }
  return (
    <main className="mx-auto max-w-3xl space-y-4 p-6">
      <h1 className="text-3xl font-bold">Theory / My Lessons</h1>
      <p role="status">
        Your theory course has not been assigned yet. Contact your program staff to connect the
        correct course.
      </p>
      <Link
        href="/lms/support"
        className="inline-flex min-h-11 items-center rounded-xl bg-slate-950 px-5 py-3 font-bold text-white"
      >
        Get course help
      </Link>
    </main>
  );
}
