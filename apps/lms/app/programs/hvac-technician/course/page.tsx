import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { resolveCourseEnrollment } from '@/lib/enrollment/resolve-course-enrollment';
import { getCurrentUser } from '@/lib/auth';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getInstructorCurriculumLicenseStatus } from '@/lib/legal/instructorCurriculumLicense';
import { findPublishedHvacCourseId } from '@/lib/courses/resolvers';
import { canOfferHvacAgreement, HVAC_TEACHING_AGREEMENT, HVAC_TEACHING_PATH } from '@/lib/lms/hvac-teaching-presentation';

const INSTRUCTOR_LICENSE_DENIALS: Record<string, string> = {
  unsigned:
    'You have not signed the current Proprietary Curriculum and Authorized Instructor License.',
  stale_version:
    'The instructor license version could not be verified. Contact Elevate for help.',
  hash_mismatch:
    'The instructor license agreement changed and could not be verified.',
  no_license:
    'Your instructor license is not active.',
  revoked:
    'Your instructor license was revoked. Contact Elevate to renew your teaching authorization.',
  no_assignment: 'You are not assigned to teach this course.',
  unavailable: 'Your instructor license could not be verified right now. Try again later.',
};

function InstructorLicenseRequired({
  reason,
  version,
  signingAvailable,
}: {
  reason: string;
  version: string;
  signingAvailable: boolean;
}) {
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-24">
      <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <h1 className="text-2xl font-bold text-slate-950">Instructor license required</h1>
        <p className="mt-3 text-slate-700">
          {INSTRUCTOR_LICENSE_DENIALS[reason] ??
            'Your instructor license could not be verified.'}
        </p>
        <p className="mt-3 text-sm text-slate-600">
          Teaching this course requires the current Proprietary Curriculum and Authorized
          Instructor License (version {version}). The general instructor services agreement
          does not satisfy this requirement.
        </p>
        {signingAvailable ? <Link
          href={HVAC_TEACHING_AGREEMENT}
          className="mt-6 inline-flex min-h-11 items-center rounded-lg bg-cyan-800 px-5 py-3 font-bold text-white"
        >
          Read and sign the instructor license agreement
        </Link> : <p className="mt-4" role="status">No approved instructor agreement is available to sign here. Contact Elevate for help.</p>}
      </div>
    </main>
  );
}

export const metadata: Metadata = {
  title: 'HVAC Technician Course',
  description:
    'HVAC technician training with EPA Section 608 preparation, safety, diagnostics, and hands-on learning.',
};

export const dynamic = 'force-dynamic';

export default async function HvacCoursePage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login?next=/programs/hvac-technician/course');

  const db = await requireAdminClient();
  const activeCourseId = await findPublishedHvacCourseId();
  const { data: course, error: courseError } = activeCourseId
    ? await db
        .from('courses')
        .select('id, title, description, slug, is_active')
        .eq('id', activeCourseId)
        .eq('is_active', true)
        .eq('status', 'published')
        .maybeSingle()
    : { data: null, error: null };

  if (courseError) {
    throw new Error(`HVAC_COURSE_LOOKUP_FAILED:${courseError.message}`);
  }
  if (!course) {
    return (
      <main className="min-h-screen bg-slate-50 px-4 py-24">
        <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <h1 className="text-2xl font-bold text-slate-950">HVAC course is not published yet</h1>
          <p className="mt-3 text-slate-700">
            Course materials will be available here after the course is published.
          </p>
        </div>
      </main>
    );
  }

  const accessStatuses = ['active', 'enrolled', 'in_progress', 'confirmed', 'completed'];
  const enrollment = await resolveCourseEnrollment(user.id, course.id);
  if (!enrollment || !accessStatuses.includes(enrollment.status)) {
    // The paid digital bundle grants access to this course on its own.
    const { data: directEnrollment, error: directEnrollmentError } = await db
      .from('course_enrollments')
      .select('id')
      .eq('student_id', user.id)
      .eq('course_id', course.id)
      .in('status', accessStatuses)
      .is('revoked_at', null)
      .limit(1)
      .maybeSingle();
    if (directEnrollmentError) throw new Error('HVAC_COURSE_ENROLLMENT_UNAVAILABLE');
    if (!directEnrollment) {
      // Instructor entitlement: a licensed instructor assigned to teach this
      // course may view it to teach, without a learner enrollment. Anyone
      // else without enrollment gets the same 404 as before.
      const { data: instructorProfile } = await db
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .maybeSingle();
      if (!['instructor', 'program_holder'].includes(instructorProfile?.role || '')) notFound();
      const licenseStatus = await getInstructorCurriculumLicenseStatus(db, user.id, {
        courseId: course.id,
      });
      if (!licenseStatus.authorized) {
        return (
          <InstructorLicenseRequired
            reason={licenseStatus.reason}
            version={licenseStatus.agreementVersion}
            signingAvailable={await canOfferHvacAgreement(db, user.id, course.id, licenseStatus)}
          />
        );
      }
      redirect(HVAC_TEACHING_PATH);
    }
  }

  // One way to watch: enrolled learners use the canonical course home,
  // same as every other course. Instructors were redirected to teach
  // mode above; the license gate is unchanged.
  redirect(`/lms/courses/${course.id}`);
}
