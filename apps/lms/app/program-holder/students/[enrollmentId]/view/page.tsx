import { notFound } from 'next/navigation';
import { getProgramHolderWorkspaceForSection } from '@/lib/program-holder/workspace';
import { buildStudentCourseView, isEnrollmentOnRoster } from '@/lib/program-holder/student-view';
import { StudentCourseReplica } from '@/components/program-holder/StudentCourseReplica';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Student Course View | Program Holder',
  robots: { index: false, follow: false },
};

/**
 * View-as-student replica (Phase 5), holder-side and READ-ONLY.
 *
 * Data comes from the same section-scoped workspace load as the
 * Students page, so roster scoping is identical to the Phase 2
 * drill-down: the enrollment must be on THIS holder's roster (the
 * loader scopes `enrollments` by program_holder_id / regional team) and
 * must have a Phase 2 lesson detail. Anything else 404s — another
 * holder's student is never rendered. This is a replica rendered inside
 * the holder portal, not impersonation: no portal-preview handoff, no
 * learner session, no writes.
 */
export default async function Page({
  params,
}: {
  params: Promise<{ enrollmentId: string }>;
}) {
  const { enrollmentId } = await params;
  const data = await getProgramHolderWorkspaceForSection('students');

  if (data.mode !== 'holder' || !isEnrollmentOnRoster(data.enrollments, enrollmentId)) {
    notFound();
  }
  const enrollment = data.enrollments.find((row: any) => row.id === enrollmentId);
  const detail = data.studentLessonDetails?.[enrollmentId];
  if (!enrollment || !detail) notFound();

  const view = buildStudentCourseView(detail);
  return (
    <StudentCourseReplica studentName={enrollment.full_name || 'Student'} view={view} />
  );
}
