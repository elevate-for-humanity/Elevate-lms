import { getApprovedInstructorCurriculumAgreement } from '@/lib/legal/instructorCurriculumAgreementPublication';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/auth/require-role';
import { HVAC_COURSE_ID } from '@/lib/courses/hvac-uuids';
import { isAssignedCourseInstructor } from '@/lib/lms/instructor-course-access';
import {
  INSTRUCTOR_CURRICULUM_IP_DOCUMENT_URL,
  getInstructorCurriculumLicenseStatus,
} from '@/lib/legal/instructorCurriculumLicense';
import { requireAdminClient } from '@/lib/supabase/admin';
import { siteUrls } from '@/lib/utils/site-urls';
import ApprenticeshipTeachingGuide from '@/components/apprenticeship/ApprenticeshipTeachingGuide';
import HvacSimulationReview from '@/components/lms/HvacSimulationReview';
import HvacSystemLab from '@/components/lms/HvacSystemLab';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Instructor Course Workspace', robots: { index: false, follow: false } };

export default async function InstructorCourseWorkspace({ params, searchParams }: { params: Promise<{ courseId: string }>; searchParams?: Promise<{simulationPage?:string}> }) {
  const { courseId: requestedCourseId } = await params;
  const courseId = requestedCourseId.toLowerCase();
  const { user, effectiveRoles } = await requireRole(['instructor', 'admin', 'super_admin']);
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(courseId)) notFound();

  const db = await requireAdminClient();
  const isAdmin = effectiveRoles.some(role => role === 'admin' || role === 'super_admin');
  if (!isAdmin && !await isAssignedCourseInstructor(db, user.id, courseId)) notFound();

  // Proprietary-curriculum gate (HVAC only): teaching this course also
  // requires the current instructor IP license. The general instructor
  // services agreement does not satisfy it. Other courses keep the
  // assignment-only rule.
  let instructorLicenseRef: string | null = null;
  if (!isAdmin && courseId === HVAC_COURSE_ID) {
    const licenseStatus = await getInstructorCurriculumLicenseStatus(db, user.id, { courseId });
    if (!licenseStatus.authorized) {
      const signingAvailable = ['unsigned', 'no_license', 'revoked'].includes(licenseStatus.reason) &&
        Boolean(await getApprovedInstructorCurriculumAgreement(db));
      return (
        <main className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
          <Link href="/instructor/courses" className="inline-flex min-h-11 items-center font-bold text-brand-blue-800 underline">My courses</Link>
          <h1 className="mt-3 break-words text-3xl font-black text-slate-950">Instructor license required</h1>
          <p className="mt-3 max-w-2xl leading-relaxed text-slate-700">
            Teaching the HVAC course requires the current Proprietary Curriculum and Authorized
            Instructor License (version {licenseStatus.agreementVersion}). Your license status
            is: {licenseStatus.reason}. The general instructor services agreement does not
            satisfy this requirement.
          </p>
          {signingAvailable ? <a
            href={`${siteUrls.site}${INSTRUCTOR_CURRICULUM_IP_DOCUMENT_URL}`}
            className="mt-6 inline-flex min-h-11 items-center rounded-lg bg-brand-blue-700 px-4 py-3 font-bold text-white"
          >
            Read and sign the instructor license agreement
          </a> : <p className="mt-4" role="status">No approved instructor agreement is available to sign here. Contact Elevate for help.</p>}
        </main>
      );
    }
    instructorLicenseRef = licenseStatus.licenseReference;
  }

  const { data: course, error } = await db.from('lms_courses').select('id,title').eq('id', courseId).maybeSingle();
  if (error) throw new Error('Instructor course could not be loaded');
  if (!course) notFound();

  // Every course gets the same workspace, not only HVAC: syllabus outline
  // from the live modules/lessons, the program workbook, and the enrolled
  // roster with progress. Empty sections say so honestly.
  const [{ data: courseRow }, { data: modules }, { data: lessons }, { data: enrollments }] = await Promise.all([
    db.from('courses').select('id,program_id,slug').eq('id', courseId).maybeSingle(),
    db.from('course_modules').select('id,title,order_index').eq('course_id', courseId).eq('is_published', true).order('order_index'),
    db.from('course_lessons').select('id,module_id,title,order_index,duration_minutes,learning_objectives,instructor_notes').eq('course_id', courseId).eq('is_published', true).order('order_index'),
    db.from('program_enrollments').select('user_id,status,progress_percent,enrolled_at').eq('course_id', courseId).limit(200),
  ]);
  const { data: teachingProgram, error: teachingProgramError } = courseRow?.program_id
    ? await db.from('programs').select('slug,is_apprenticeship,program_type,dol_registered').eq('id', courseRow.program_id).maybeSingle()
    : { data: null, error: null };
  // Query only the already-authorized assigned course's program. Fail closed for missing data.
  const programSlug = !teachingProgramError ? teachingProgram?.slug || courseRow?.slug || '' : '';
  const apprenticeship = teachingProgram?.is_apprenticeship === true || teachingProgram?.program_type === 'apprenticeship' || teachingProgram?.dol_registered === true;
  const { data: workbooks } = courseRow?.program_id
    ? await db.from('digital_workbooks').select('id,title,slug').eq('program_id', courseRow.program_id).eq('is_active', true).order('title')
    : { data: [] as { id: string; title: string; slug: string }[] };
  const rosterIds = [...new Set((enrollments ?? []).map((e: any) => e.user_id).filter(Boolean))];
  const { data: profiles } = rosterIds.length
    ? await db.from('profiles').select('id,first_name,last_name,email').in('id', rosterIds)
    : { data: [] as any[] };
  const profileById = new Map((profiles ?? []).map((p: any) => [p.id, p]));
  const lessonsByModule = new Map<string, any[]>();
  for (const lesson of lessons ?? []) {
    const list = lessonsByModule.get(lesson.module_id) ?? [];
    list.push(lesson);
    lessonsByModule.set(lesson.module_id, list);
  }

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      <Link href="/instructor/courses" className="inline-flex min-h-11 items-center font-bold text-brand-blue-800 underline">My courses</Link>
      {instructorLicenseRef ? (
        <div className="mt-4 rounded-xl border border-amber-300 bg-amber-100 p-4 text-sm font-bold text-amber-950">
          Licensed instructor view · Ref {instructorLicenseRef} · Elevate proprietary curriculum
          — for assigned teaching only. Do not copy, redistribute, or share.
        </div>
      ) : null}
      <h1 className="mt-3 break-words text-3xl font-black text-slate-950">{course.title}</h1>
      <nav aria-label="Course resources" className="mt-5 flex flex-wrap gap-3">
        {course.id === HVAC_COURSE_ID && instructorLicenseRef && (
          <a href={`${siteUrls.lms}/programs/hvac-technician/teach`} className="inline-flex min-h-11 items-center rounded-lg bg-brand-blue-700 px-4 font-bold text-white">
            Present lessons from Lesson 1
          </a>
        )}
        <Link href={`/instructor/courses/${course.id}/assignments`} className="inline-flex min-h-11 items-center rounded-lg border px-4 font-bold">Assignments</Link>
        <Link href={`/instructor/courses/${course.id}/gradebook`} className="inline-flex min-h-11 items-center rounded-lg border px-4 font-bold">Gradebook</Link>
        {course.id === HVAC_COURSE_ID ? (
          <a href={`${siteUrls.site}/docs/syllabi/hvac-technician.md`} className="inline-flex min-h-11 items-center rounded-lg bg-brand-blue-700 px-4 font-bold text-white">View HVAC syllabus</a>
        ) : (
          <a href={`${siteUrls.lms}/api/syllabi/${course.id}`} className="inline-flex min-h-11 items-center rounded-lg bg-brand-blue-700 px-4 font-bold text-white">Download syllabus</a>
        )}
        {(workbooks ?? []).map((workbook: any) => (
          <a key={workbook.id} href={`${siteUrls.lms}/workbooks/${workbook.slug}`} className="inline-flex min-h-11 items-center rounded-lg border px-4 font-bold">
            Workbook: {workbook.title}
          </a>
        ))}
      </nav>
      {programSlug && apprenticeship && <ApprenticeshipTeachingGuide programSlug={programSlug} audience="instructor" assignedApprenticeship />}
      <section aria-labelledby="syllabus-outline" className="mt-8">
        <h2 id="syllabus-outline" className="text-xl font-black text-slate-950">Syllabus outline</h2>
        {(modules ?? []).length === 0 ? (
          <p className="mt-3 text-slate-700">No published modules yet for this course. Modules and lessons appear here as soon as they are published.</p>
        ) : (
          <ol className="mt-4 space-y-4">
            {(modules ?? []).map((module: any, index: number) => (
              <li key={module.id} className="rounded-xl border border-slate-200 bg-white p-4">
                <h3 className="font-bold text-slate-950">{index + 1}. {module.title}</h3>
                <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-slate-700">
                  {(lessonsByModule.get(module.id) ?? []).map((lesson: any) => (
                    <li key={lesson.id}>
                      {lesson.title}
                      {lesson.duration_minutes ? <span className="text-slate-500"> · {lesson.duration_minutes} min</span> : null}
                      {apprenticeship && (
                        <details className="mt-1 text-sm">
                          <summary className="cursor-pointer font-semibold">Teaching objectives and notes</summary>
                          {Array.isArray(lesson.learning_objectives) && lesson.learning_objectives.some((o: unknown) => typeof o === 'string' && o.trim()) ? (
                            <ul className="mt-2 list-disc pl-5">
                              {lesson.learning_objectives.filter((o: unknown): o is string => typeof o === 'string' && Boolean(o.trim())).map((objective: string, idx: number) => <li key={idx}>{objective}</li>)}
                            </ul>
                          ) : <p className="mt-2 text-amber-900">No specific objectives recorded for this lesson.</p>}
                          {typeof lesson.instructor_notes === 'string' && lesson.instructor_notes.trim() ? <p className="mt-2 whitespace-pre-line">{lesson.instructor_notes}</p> : <p className="mt-2 text-amber-900">Lesson-specific instructor notes have not been verified. Consult the coordinator before assigning new required activities.</p>}
                        </details>
                      )}
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ol>
        )}
      </section>
      <section aria-labelledby="course-roster" className="mt-8">
        <h2 id="course-roster" className="text-xl font-black text-slate-950">
          Enrolled students ({(enrollments ?? []).length})
        </h2>
        {(enrollments ?? []).length === 0 ? (
          <p className="mt-3 text-slate-700">No students are enrolled in this course yet.</p>
        ) : (
          <ul className="mt-4 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            {(enrollments ?? []).map((enrollment: any) => {
              const profile = profileById.get(enrollment.user_id);
              const name = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || profile?.email || 'Student';
              return (
                <li key={enrollment.user_id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <span className="font-semibold text-slate-900">{name}</span>
                  <span className="text-sm text-slate-600">
                    {enrollment.status ?? 'enrolled'}
                    {typeof enrollment.progress_percent === 'number' ? ` · ${Math.round(enrollment.progress_percent)}% progress` : ''}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {course.id === HVAC_COURSE_ID && <HvacSystemLab />}
      {course.id === HVAC_COURSE_ID && <HvacSimulationReview page={(await searchParams)?.simulationPage} />}
    </main>
  );
}
