import { Metadata } from 'next';
import Link from 'next/link';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import { loadCourseCompletenessReport } from '@/lib/admin/course-completeness-report';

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
  const rows = await loadCourseCompletenessReport(db);
  const incomplete = rows.filter((r) => !r.completeness.complete);

  return (
    <div className="min-h-screen bg-slate-50">
      <section className="border-b border-slate-200 bg-white py-6">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <Link href="/courses" className="text-sm font-bold text-slate-600 underline">
            Back to courses
          </Link>
          <h1 className="mt-2 text-2xl font-bold text-slate-900">Course completeness</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-500">
            A course is complete only when every lesson is published with a nonzero duration, the
            course carries at least one student-visible assignment, every assessment has saved
            questions, and no lesson&apos;s objectives are bare codes.{' '}
            {rows.length} courses checked · {incomplete.length} incomplete ·{' '}
            {rows.length - incomplete.length} complete.
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="w-full min-w-[960px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Course</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Completeness</th>
                <th className="px-4 py-3">Lessons (published / total)</th>
                <th className="px-4 py-3">Assignments (visible / carried)</th>
                <th className="px-4 py-3">Tests &amp; questions</th>
                <th className="px-4 py-3">Gaps</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const c = row.completeness;
                return (
                  <tr key={row.courseId} className="border-b border-slate-100 align-top">
                    <td className="px-4 py-3 font-bold text-slate-900">{row.title}</td>
                    <td className="px-4 py-3 text-slate-600">{row.status ?? '—'}</td>
                    <td className="px-4 py-3">
                      {c.complete ? (
                        <span className="inline-flex rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                          Complete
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
                              {a.title}: {a.questionCount} question{a.questionCount === 1 ? '' : 's'}
                              {a.passingScoreConfigured ? '' : ' · no passing score set'}
                            </span>
                          ))}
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
