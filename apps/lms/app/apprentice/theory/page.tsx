import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { resolvePortalPreviewSubject } from '@/lib/admin/portal-preview';
import { resolveApprenticeshipRuntimeContext } from '@/lib/apprenticeship/runtime-context';
import { courseOverviewPath } from '@/lib/lms/routes';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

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
