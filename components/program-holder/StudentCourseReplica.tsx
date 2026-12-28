import Link from 'next/link';
import type { LessonState } from '@/lib/program-holder/lesson-detail';
import type { StudentCourseView } from '@/lib/program-holder/student-view';

const STATE_LABEL: Record<LessonState, string> = {
  completed: 'Completed',
  opened: 'Opened',
  untouched: 'Not started',
};

const STATE_CLASS: Record<LessonState, string> = {
  completed: 'bg-emerald-100 text-emerald-900',
  opened: 'bg-amber-100 text-amber-900',
  untouched: 'bg-slate-100 text-slate-600',
};

/**
 * View-as-student replica (Phase 5): the student's course exactly as
 * they see it — modules and lessons in order, each lesson's state, the
 * dashboard progress percent, and their next step — rendered inside the
 * holder portal. Strictly read-only: no forms, no write actions, and no
 * links into the student's own session surfaces; the only link goes
 * back to the holder's Students list.
 */
export function StudentCourseReplica({
  studentName,
  view, enrollmentId, lessonPreview,
}: {
  studentName: string;
  view: StudentCourseView;
  enrollmentId?: string;
  lessonPreview?: { title: string; html: string; mediaAvailable: boolean };
}) {
  return (
    <div className="space-y-6">
      <div
        role="note"
        className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm font-bold text-amber-900"
      >
        Viewing {studentName}&rsquo;s assigned course and recorded progress — read-only.
      </div>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-slate-950">{studentName}</h1>
          <p className="mt-1 text-sm text-slate-600">
            {view.totalLessons > 0 ? (
              <>
                {view.completedLessons} of {view.totalLessons} lessons completed ({view.progressPercent}
                %) · {view.openedLessons} opened · {view.untouchedLessons} not started
              </>
            ) : (
              'No published lessons for this enrollment yet.'
            )}
          </p>
          {view.totalLessons > 0 && (
            <div
              className="mt-3 h-3 w-64 max-w-full overflow-hidden rounded-full bg-slate-200"
              role="progressbar"
              aria-valuenow={view.progressPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`Course progress ${view.progressPercent}%`}
            >
              <div className="h-full bg-emerald-600" style={{ width: `${view.progressPercent}%` }} />
            </div>
          )}
        </div>
        <Link
          href="/program-holder/students"
          className="inline-flex min-h-10 items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-black text-slate-800"
        >
          Back to Students
        </Link>
      </div>

      {view.nextStep ? (
        <section className="rounded-xl border border-blue-200 bg-blue-50 p-4">
          <h2 className="text-sm font-black text-blue-950">Next step</h2>
          <p className="mt-1 text-sm text-blue-900">
            <strong>{view.nextStep.lessonTitle}</strong> — {view.nextStep.courseTitle} ·{' '}
            {view.nextStep.moduleTitle}
          </p>
          <p className="mt-1 text-xs text-blue-800">
            This is the next lesson {studentName} sees as incomplete when they open their course.
          </p>
        </section>
      ) : view.allComplete ? (
        <section className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <h2 className="text-sm font-black text-emerald-950">Course complete</h2>
          <p className="mt-1 text-sm text-emerald-900">
            {studentName} has completed every published lesson in this course.
          </p>
        </section>
      ) : null}

      {lessonPreview && <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
        <h2 className="text-xl font-black">{lessonPreview.title}</h2>
        {lessonPreview.html ? <div className="prose max-w-none mt-4" dangerouslySetInnerHTML={{ __html: lessonPreview.html }} /> : <p className="mt-3 text-sm">This lesson has no separately viewable published reading material, or is an assessment.</p>}
        {lessonPreview.mediaAvailable && <p className="mt-3 text-sm">This lesson includes video. Playback and interactive work remain in the student's secured learning session.</p>}
        <p className="mt-3 text-xs text-slate-600">This instructional preview cannot submit answers, change grades, or advance student progress.</p>
      </section>}
      {view.courses.map((course) => (
        <section key={course.courseId} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
          <h2 className="text-lg font-black text-slate-950">
            {course.title} — {course.completedLessons}/{course.totalLessons} completed (
            {course.progressPercent}%)
          </h2>
          <div className="mt-3 space-y-4">
            {course.modules.map((module, moduleIndex) => (
              <div key={module.moduleId ?? `module-${moduleIndex}`}>
                <p className="text-xs font-black uppercase tracking-wide text-slate-500">{module.title}</p>
                <ul className="mt-1 divide-y divide-slate-100">
                  {module.lessons.map((lesson) => (
                    <li key={lesson.lessonId} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                      {enrollmentId ? <Link className="min-w-0 break-words font-semibold text-blue-800 underline" href={`/program-holder/students/${encodeURIComponent(enrollmentId)}/view?lesson=${encodeURIComponent(lesson.lessonId)}`}>{lesson.title}</Link> : <span className="min-w-0 break-words">{lesson.title}</span>}
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-black ${STATE_CLASS[lesson.state]}`}
                      >
                        {STATE_LABEL[lesson.state]}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      ))}
      {view.totalLessons === 0 && (
        <p className="text-sm text-slate-500">
          This enrollment&rsquo;s program has no published course lessons to show yet.
        </p>
      )}
    </div>
  );
}
