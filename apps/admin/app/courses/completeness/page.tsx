import { Metadata } from 'next';
import Link from 'next/link';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import {
  loadCourseCompletenessReport,
  loadProgramDeliveryInventory,
  findCourseIdentityIssues,
} from '@/lib/admin/course-completeness-report';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Course Completeness | Elevate Admin',
  description:
    'Every course checked against the completeness standard: lessons published, durations set, assignments present, assessment questions saved.',
};

/**
 * One-screen Completeness report (Dec 7, 2026, C1): every LMS course with
 * its four dimensions — modules/lessons, assignments, tests, and
 * per-assessment saved-question counts — plus the specific gaps. This is
 * the checklist the content build-out burns down; incompleteness can no
 * longer hide behind a Published label.
 */
export default async function CourseCompletenessPage() {
  await requireRole(['admin', 'super_admin', 'staff']);
  const db = await requireAdminClient();
  const [rows, programInventory] = await Promise.all([
    loadCourseCompletenessReport(db),
    loadProgramDeliveryInventory(db),
  ]);
  const incomplete = rows.filter((r) => !r.completeness.complete);
  const identity = findCourseIdentityIssues(rows);

  return (
    <div className="min-h-screen bg-slate-50">
      <section className="border-b border-slate-200 bg-white py-6">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <Link href="/courses" className="text-sm font-bold text-slate-600 underline">
            Back to courses
          </Link>
          <h1 className="mt-2 text-2xl font-bold text-slate-900">Course completeness</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-500">
            The basic content checklist requires every lesson to be published with a nonzero
            duration, the course carries at least one student-visible assignment, every assessment
            has saved questions, and no lesson&apos;s objectives are bare codes. {rows.length}{' '}
            courses checked · {incomplete.length} incomplete · {rows.length - incomplete.length}{' '}
            pass the basic checklist.
          </p>
          <p className="mt-3 max-w-3xl text-sm text-slate-700">
            Interactive coverage inventories published authored content and linked workbooks. It
            does not certify working 3D, grading, accessibility, or saved progress. Every program
            still needs an authenticated learner run through its 3D tasks, assignments, and
            save/reopen workflow. Missing records may reflect a partner-delivered course or a
            course-identity issue; verify delivery before rebuilding.
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 pt-6 sm:px-6">
        <details className="rounded-2xl border border-slate-200 bg-white p-5">
          <summary className="cursor-pointer text-lg font-bold text-slate-900">
            Active program delivery inventory ({programInventory.length})
          </summary>
          <p className="mt-3 max-w-3xl text-sm text-slate-700">
            This includes programs without course links. Internal delivery needs linked curriculum;
            external delivery needs provider and learner-access verification. Flags and links are
            evidence to review, not permission to rebuild, merge, or publish a program.
          </p>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <caption className="sr-only">
                Active programs, delivery models, course links and verification needs
              </caption>
              <thead>
                <tr className="border-b border-slate-200">
                  <th scope="col" className="p-3">
                    Program
                  </th>
                  <th scope="col" className="p-3">
                    Delivery model / LMS flag
                  </th>
                  <th scope="col" className="p-3">
                    Linked active / published courses
                  </th>
                  <th scope="col" className="p-3">
                    Review needed
                  </th>
                </tr>
              </thead>
              <tbody>
                {programInventory.map((program) => (
                  <tr key={program.programId} className="border-b border-slate-100 align-top">
                    <td className="p-3 font-semibold">
                      {program.title}
                      <span className="block text-xs font-normal text-slate-500">
                        {program.slug}
                      </span>
                    </td>
                    <td className="p-3">
                      {program.deliveryModel ?? 'Unspecified'} /{' '}
                      {program.hasLmsCourse === null
                        ? 'unspecified'
                        : program.hasLmsCourse
                          ? 'yes'
                          : 'no'}
                    </td>
                    <td className="p-3">
                      {program.linkedActiveCourses} / {program.linkedPublishedCourses}
                    </td>
                    <td className="max-w-xl p-3">{program.finding}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {programInventory.length === 0 ? (
              <p className="py-4 text-sm">No active, unarchived catalog programs found.</p>
            ) : null}
          </div>
        </details>
      </section>

      {identity.duplicatePrograms.length > 0 || identity.orphanCourses.length > 0 ? (
        <section className="mx-auto max-w-7xl px-4 pt-6 sm:px-6">
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
            <h2 className="text-lg font-bold text-amber-950">Course identity needs a decision</h2>
            <p className="mt-1 text-sm text-amber-900">
              These records are surfaced, never merged automatically: which course record students
              are pointed at is an owner decision, backed by the enrollment counts below and data
              pack 19.
            </p>
            {identity.duplicatePrograms.map((group) => (
              <div key={group.programId} className="mt-4">
                <p className="text-sm font-bold text-slate-900">
                  {group.programTitle ?? 'Program'} — {group.courses.length} course records
                </p>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-700">
                  {group.courses.map((course) => (
                    <li key={course.courseId}>
                      {course.title} ({course.status ?? 'no status'}) —{' '}
                      {course.completeness.lessonsPublished}/{course.completeness.lessonsTotal}{' '}
                      lessons published · {course.enrollmentCount} course enrollments
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {identity.orphanCourses.length > 0 ? (
              <div className="mt-4">
                <p className="text-sm font-bold text-slate-900">
                  Courses with no program link ({identity.orphanCourses.length})
                </p>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-700">
                  {identity.orphanCourses.map((course) => (
                    <li key={course.courseId}>
                      {course.title} ({course.status ?? 'no status'}) —{' '}
                      {course.completeness.lessonsPublished}/{course.completeness.lessonsTotal}{' '}
                      lessons published · {course.enrollmentCount} course enrollments
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      <section className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="w-full min-w-[960px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Course</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Basic content checklist</th>
                <th className="px-4 py-3">Lessons (published / total)</th>
                <th className="px-4 py-3">Assignments (visible / carried)</th>
                <th className="px-4 py-3">Tests &amp; questions</th>
                <th className="px-4 py-3">Interactive learning evidence</th>
                <th className="px-4 py-3">Gaps</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const c = row.completeness;
                return (
                  <tr key={row.courseId} className="border-b border-slate-100 align-top">
                    <td className="px-4 py-3 font-bold text-slate-900">
                      {row.title}
                      <span className="block text-xs font-medium text-slate-500">
                        {row.programTitle ?? 'No program link'} · {row.enrollmentCount} enrollments
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{row.status ?? '—'}</td>
                    <td className="px-4 py-3">
                      {c.complete ? (
                        <span className="inline-flex rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                          Basic checklist passed
                        </span>
                      ) : (
                        <span className="inline-flex rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-bold text-rose-800">
                          Incomplete
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {c.lessonsPublished} / {c.lessonsTotal}
                      <span className="block text-xs text-slate-500">
                        {c.lessonsWithDuration} with duration
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {c.assignmentsVisible} / {c.assignmentsTotal}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {c.assessments.length === 0
                        ? 'No assessments'
                        : c.assessments.map((a) => (
                            <span key={a.lessonId} className="block">
                              {a.title}: {a.questionCount} question
                              {a.questionCount === 1 ? '' : 's'}
                              {a.passingScoreConfigured ? '' : ' · no passing score set'}
                            </span>
                          ))}
                    </td>
                    <td className="min-w-72 px-4 py-3 text-slate-700">
                      {row.learningExperience ? (
                        <div className="space-y-2">
                          <p className="font-bold">Authored content only</p>
                          <p>
                            {row.learningExperience.interactiveLessons} /{' '}
                            {row.learningExperience.publishedLessons} published lessons with
                            supported interactions
                          </p>
                          <p>
                            {row.learningExperience.exerciseLessons} guided-exercise lessons ·{' '}
                            {row.learningExperience.simulationLessons} supported simulation
                            specifications
                          </p>
                          <p>
                            {row.learningExperience.sourceWired3DScenarioLessons} source-wired 3D
                            scenario lessons (not runtime verified)
                          </p>
                          <p>
                            {row.learningExperience.rubricLessons} practical rubrics ·{' '}
                            {row.learningExperience.meaningfulAssignments} assignments with
                            instructions
                          </p>
                          <p>
                            {row.learningExperience.linkedWorkbookSections} workbook sections linked
                            to published lessons
                          </p>
                          <p className="font-semibold text-amber-900">
                            3D and save/reopen verification required
                          </p>
                          <details>
                            <summary className="cursor-pointer font-semibold">
                              Review learning-experience gaps ({row.learningExperience.gaps.length})
                            </summary>
                            <ul className="mt-2 list-disc space-y-2 pl-4">
                              {row.learningExperience.gaps.map((gap, index) => (
                                <li key={`${gap.kind}-${gap.lessonId ?? index}`}>
                                  {gap.lessonTitle ? (
                                    <span className="font-semibold">{gap.lessonTitle}: </span>
                                  ) : null}
                                  {gap.detail}
                                  {gap.lessonId ? (
                                    <span className="block break-all text-xs text-slate-500">
                                      Lesson {gap.lessonId}
                                    </span>
                                  ) : null}
                                </li>
                              ))}
                            </ul>
                          </details>
                        </div>
                      ) : (
                        <p>Learning-experience evidence unavailable; verification required.</p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {c.gaps.length === 0 ? (
                        <span className="text-slate-400">—</span>
                      ) : (
                        <ul className="list-disc space-y-1 pl-4">
                          {c.gaps.map((gap) => (
                            <li key={gap}>{gap}</li>
                          ))}
                        </ul>
                      )}
                      {c.warnings.length > 0 ? (
                        <ul className="mt-2 list-disc space-y-1 pl-4 text-amber-700">
                          {c.warnings.map((warning) => (
                            <li key={warning}>{warning}</li>
                          ))}
                        </ul>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 ? (
            <p className="p-6 text-sm text-slate-600">No courses found.</p>
          ) : null}
        </div>
      </section>
    </div>
  );
}
