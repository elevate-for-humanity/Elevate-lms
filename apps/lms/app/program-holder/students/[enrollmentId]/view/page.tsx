import { notFound } from 'next/navigation';
import { getProgramHolderWorkspaceForSection } from '@/lib/program-holder/workspace';
import { buildStudentCourseView, isEnrollmentOnRoster, findRosterLesson } from '@/lib/program-holder/student-view';
import { StudentCourseReplica } from '@/components/program-holder/StudentCourseReplica';
import { requireProgramHolder } from '@/lib/auth/require-program-holder';
import { learnerProfileId } from '@/lib/program-holder/enrollment-identity';
import { sanitizeLessonHtml } from '@/lib/security/sanitize-html';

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
  params, searchParams,
}: {
  params: Promise<{ enrollmentId: string }>;
  searchParams: Promise<{ lesson?: string }>;
}) {
  const { enrollmentId } = await params;
  const data = await getProgramHolderWorkspaceForSection('students');

  if (data.mode !== 'holder' || !isEnrollmentOnRoster(data.enrollments, enrollmentId)) {
    notFound();
  }
  const enrollment = data.enrollments.find((row: any) => row.id === enrollmentId);
  const detail = data.studentLessonDetails?.[enrollmentId];
  if (!enrollment) notFound();
  if (!detail) return <p role="alert" className="rounded-lg border bg-amber-50 p-4">Course progress is temporarily unavailable. Reload this page; no progress has been reset.</p>;
  const view = buildStudentCourseView(detail);
  const selected = (await searchParams)?.lesson;
  let lessonPreview: { title: string; html: string; mediaAvailable: boolean } | undefined;
  if (selected) {
    const scoped = findRosterLesson(view, selected);
    const learner = learnerProfileId(enrollment);
    if (!scoped || !learner) notFound();
    const ctx = await requireProgramHolder();
    if (ctx.mode !== 'holder') notFound();
    // Do not expose another student's material or an unassigned course simply
    // because a program references it. Check the actual course enrollment.
    const { data: access, error: accessError } = await ctx.db.from('course_enrollments').select('id')
      .eq('student_id', learner).eq('course_id', scoped.courseId).in('status', ['active','completed']).is('revoked_at', null).limit(1);
    if (accessError) throw new Error('Student course access could not be verified.');
    if (!access?.length) notFound();
    const { data: lesson, error } = await ctx.db.from('course_lessons')
      .select('id,title,rendered_html,lesson_type,video_url').eq('id', selected).eq('course_id', scoped.courseId).eq('is_published', true).maybeSingle();
    if (error) throw new Error('Published lesson could not be loaded.');
    if (!lesson) notFound();
    // Assessment keys and mutable student submissions are deliberately not selected.
    lessonPreview = { title: lesson.title, html: lesson.lesson_type === 'lesson' ? sanitizeLessonHtml(lesson.rendered_html || '') : '', mediaAvailable: Boolean(lesson.video_url) };
  }
  return <StudentCourseReplica studentName={enrollment.full_name || 'Student'} enrollmentId={enrollmentId} view={view} lessonPreview={lessonPreview} />;
}
