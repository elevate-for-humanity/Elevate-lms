import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { isFundingVerificationPending } from '@/lib/enrollment/enrollment-flow';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  title: 'Enrollment Processing | Elevate LMS',
};

type SearchParams = Promise<{ courseId?: string }>;

/**
 * This page used to tell students their course content was locked until an
 * administrator confirmed their funding, and asked them for proof of
 * funding. That is retired (owner directive, Dec 14, 2026): funding
 * verification is a staff/agency back-office process, it is never the
 * student's paperwork, and it never locks a student's access. Students who
 * land here are sent straight to their course or dashboard; the notice
 * below remains only for enrollments still being processed for reasons
 * unrelated to funding.
 */
export default async function EnrollmentPendingPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const { courseId } = await searchParams;

  const supabase = await createClient();

  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  if (!user) redirect('/login?redirect=/lms/enrollment-pending');

  const db = await requireAdminClient();
  const { data: enrollments } = await db
    .from('program_enrollments')
    .select('enrollment_state, status, course_id')
    .eq('user_id', user.id);

  const rows = enrollments ?? [];
  const fundingPending = rows.some((row) => isFundingVerificationPending(row));

  if (courseId) {
    const courseEnrollment = rows.find((row) => row.course_id === courseId);
    // A funding-verification-pending enrollment has full access — send the
    // student to the course, never to a funding lock page.
    if (!courseEnrollment || fundingPending || isFundingVerificationPending(courseEnrollment)) {
      redirect(`/lms/courses/${courseId}`);
    }
  }

  if (fundingPending) {
    redirect('/lms/dashboard');
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('full_name, email')
    .eq('id', user.id)
    .maybeSingle();

  return (
    <main className="min-h-screen bg-white flex items-center justify-center px-4">
      <div className="max-w-lg w-full bg-white rounded-xl border border-slate-200 shadow-sm p-8 text-center">
        <div className="w-16 h-16 bg-brand-blue-100 rounded-full flex items-center justify-center mx-auto mb-6">
          <svg
            className="w-8 h-8 text-brand-blue-600"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={1.5}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z"
            />
          </svg>
        </div>

        <h1 className="text-2xl font-bold text-slate-900 mb-2">Your enrollment is being processed</h1>

        <p className="text-slate-700 mb-6">
          {profile?.full_name ? `Hi ${profile.full_name.split(' ')[0]}, our` : 'Our'} team is
          finishing your enrollment setup. Nothing is required from you — in particular, you never
          need to provide funding paperwork. Funding is arranged directly between Elevate and the
          funding agency, and it never holds up your course access.
        </p>

        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <Link
            href="/lms/dashboard"
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-brand-blue-600 text-white text-sm font-medium hover:bg-brand-blue-700"
          >
            Go to My Dashboard
          </Link>
          <a
            href="mailto:admissions@elevateforhumanity.org"
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg border border-slate-300 text-slate-900 text-sm font-medium hover:bg-slate-50"
          >
            Contact Admissions
          </a>
        </div>
      </div>
    </main>
  );
}
