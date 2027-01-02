import { isCompletedLearnerRecordRoute } from '@/lib/career/free-career-routes.mjs';
import CanonicalLearnerWorkspaceLayout from '@/components/lms/LearnerWorkspaceLayout';
import { headers } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { resolvePortalPreviewSubject } from '@/lib/admin/portal-preview';
import { redirect } from 'next/navigation';
import {
  hasApprovedPaidLearnerEnrollment,
  hasCareerServicesEnrollment,
  hasCompletedLearnerRecordAccess,
} from '@/lib/learner/approved-paid-admission.mjs';
import { isAdmissionRoute as isAdmissionRoutePath } from '@/lib/learner/admission-routes.mjs';
import { isCareerServicesRoute as isCareerServicesRoutePath } from '@/lib/learner/career-services-routes.mjs';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { PreferenceApplier } from '@/components/lms/PreferenceSettings';

export const dynamic = 'force-dynamic';

/**
 * Authenticated learner workspace boundary. The LMS middleware blocks anonymous
 * access before render; this layout adds role authorization and the canonical
 * learner navigation shell for every route in the (app) group.
 */
export default async function LearnerWorkspaceLayout({ children }: { children: React.ReactNode }) {
  const userDb = await createClient();
  const verifiedSession = await getVerifiedUser(userDb);
  const user = verifiedSession.user;
  const pathname = (await headers()).get('x-pathname') || '/lms/dashboard';

  {
    const db = await requireAdminClient();
    const subject = await resolvePortalPreviewSubject(db, user?.id);
    const actor = user
      ? (await db.from('profiles').select('role').eq('id', user.id).maybeSingle()).data
      : null;
    const isAdmin =
      subject.previewing || ['admin', 'super_admin'].includes(String(actor?.role || ''));
    // Fail closed for learners before rendering navigation or course data.
    // Keep the application, payment, and required admissions steps reachable.
    // An admin preview retains read-only access without granting learner rights.
    const isAdmissionRoute = isAdmissionRoutePath(pathname);
    if (user && !isAdmin && !isAdmissionRoute) {
      // Career Services is not behind the paid-and-approved admission
      // gate (owner rule, Dec 22, 2026): a signed-in learner with an
      // active or completed enrollment that has not been revoked reaches
      // the career home, resume builder, and job feed on the strength of
      // the enrollment alone. Every other workspace route keeps the full
      // gate below.
      // Reland of #3443: a completed learner with an unrevoked prior
      // access grant also keeps read access to their historical record
      // routes (dashboard, progress, certificates, calendar) even when
      // the full paid-and-approved prongs no longer pass.
      const alumniRecordAccess =
        isCompletedLearnerRecordRoute(pathname) &&
        (await hasCompletedLearnerRecordAccess(db, user.id));
      const admitted =
        alumniRecordAccess ||
        (isCareerServicesRoutePath(pathname)
          ? await hasCareerServicesEnrollment(db, user.id)
          : await hasApprovedPaidLearnerEnrollment(db, user.id));
      if (!admitted) redirect('/lms/access-pending');
      // Billing access hold (lib/billing/access-hold.ts): a past-due
      // self-pay learner is sent to /billing-required until the past-due
      // invoice is paid; the hold lifts automatically when payment is
      // recorded. Billing itself lives outside this workspace group and
      // stays reachable so the student can pay.
      const { getBillingHold } = await import('@/lib/billing/access-hold');
      const hold = await getBillingHold(db, user.id);
      if (hold.held) redirect('/billing-required?reason=past_due');
    }
    const isDashboard = pathname === '/lms' || pathname === '/lms/dashboard';
    const hasReadOnlyModule =
      subject.previewing &&
      ['/lms/calendar', '/lms/assignments', '/lms/grades', '/lms/quizzes', '/lms/career', '/lms/certification/upload', '/lms/resume-builder'].includes(pathname);
    // The canonical paid-and-approved enrollment check above is the workspace
    // boundary. Do not re-read optional application history after it authorizes
    // the learner: a missing admissions-history table must not replace an
    // approved learner's dashboard with an error page. Program-specific beauty
    // access remains enforced at the course, lesson, and API boundaries.
    if (hasReadOnlyModule) {
      return (
        <CanonicalLearnerWorkspaceLayout showLearnerNotices={false}>
          <div
            role="status"
            className="mx-4 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"
          >
            <span>Administrator preview — learner records are read-only.</span>
            <a href="/api/admin/preview?end=1" className="font-semibold underline">
              Exit administrator preview
            </a>
          </div>
          {children}
        </CanonicalLearnerWorkspaceLayout>
      );
    }
    if (isAdmin && !isDashboard && !hasReadOnlyModule) {
      return (
        <CanonicalLearnerWorkspaceLayout>
          <AdminModulePreview pathname={pathname} previewing={subject.previewing} />
        </CanonicalLearnerWorkspaceLayout>
      );
    }
  }

  return (
    <CanonicalLearnerWorkspaceLayout>
      <PreferenceApplier />
      {children}
    </CanonicalLearnerWorkspaceLayout>
  );
}

const MODULE_TITLE_OVERRIDES: Record<string, string> = {
  'student-mou': 'Student Participation MOU',
  'student-participation-mou': 'Student Participation MOU',
  mou: 'MOU',
};

function moduleTitleFromPath(pathname: string): string {
  const segment = pathname.split('/').filter(Boolean).pop() || 'student module';
  if (MODULE_TITLE_OVERRIDES[segment]) return MODULE_TITLE_OVERRIDES[segment];
  // Humanize the slug properly (the CSS `capitalize` class rendered
  // "student mou" as "Student Mou" — wrong casing for the MOU acronym).
  return segment
    .split('-')
    .filter(Boolean)
    .map((word) => (word.toLowerCase() === 'mou' ? 'MOU' : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ');
}

function AdminModulePreview({ pathname, previewing }: { pathname: string; previewing: boolean }) {
  const moduleName = moduleTitleFromPath(pathname);
  return (
    <main className="mx-auto max-w-5xl rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
      <p className="text-xs font-black uppercase tracking-[0.16em] text-blue-700">
        Administrator portal preview
      </p>
      <h1 className="mt-2 text-3xl font-black capitalize text-slate-950">{moduleName}</h1>
      <p className="mt-3 max-w-3xl text-sm font-medium leading-6 text-slate-700">
        {previewing
          ? 'The learner dashboard preview is read-only. Detailed records and actions stay in secured Admin management so an administrator cannot accidentally act as the learner.'
          : 'Select a learner in Admin to view their saved dashboard records. No learner is selected in this session.'}
      </p>
      <div className="mt-6 flex flex-wrap gap-3">
        <a
          href="https://admin.elevateforhumanity.org/students"
          className="rounded-xl bg-slate-950 px-5 py-3 text-sm font-black text-white"
        >
          Select or manage a learner
        </a>
        {previewing ? (
          <a
            href="/api/admin/preview?end=1"
            className="rounded-xl border border-amber-400 bg-amber-50 px-5 py-3 text-sm font-black text-amber-950"
          >
            Exit learner preview
          </a>
        ) : null}
        <a
          href="/lms/dashboard"
          className="rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-black text-slate-950"
        >
          Student PWA overview
        </a>
      </div>
    </main>
  );
}
