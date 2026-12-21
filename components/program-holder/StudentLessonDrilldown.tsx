'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { HolderStudentLessonDetail } from '@/lib/program-holder/workspace';
import type { LessonState } from '@/lib/program-holder/lesson-detail';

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
 * Per-student lesson drill-down + weekly pace editor (holder build
 * Phases 2–3). Renders the server-computed detail from
 * lib/program-holder/lesson-detail.ts + pace.ts; saving a pace target
 * posts to /api/program-holder/pace-targets and refreshes the section so
 * the due-vs-done figures are always the server's numbers.
 */
export function StudentLessonDrilldown({
  enrollmentId,
  studentName,
  detail,
}: {
  enrollmentId: string;
  studentName: string;
  detail: HolderStudentLessonDetail;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [draft, setDraft] = useState(
    detail.paceTargetLessonsPerWeek ? String(detail.paceTargetLessonsPerWeek) : '',
  );
  const { pace } = detail;

  async function saveTarget(lessonsPerWeek: number | null) {
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/program-holder/pace-targets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enrollmentId, lessonsPerWeek }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Pace target could not be saved.');
      setMessage(
        lessonsPerWeek === null
          ? `Pace target cleared for ${studentName}; the system default now applies.`
          : `Pace target saved for ${studentName}: ${lessonsPerWeek} lessons per week.`,
      );
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Pace target could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  function onSave() {
    const value = Number(draft);
    if (!Number.isInteger(value) || value <= 0) {
      setMessage('Enter a whole number of lessons per week, or clear the target to use the default.');
      return;
    }
    void saveTarget(value);
  }

  return (
    <article className="rounded-xl border border-slate-200 bg-white p-4" data-testid="student-drilldown">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words font-black text-slate-950">{studentName}</p>
          <p className="text-xs text-slate-500">
            {detail.totalLessons > 0 ? (
              <>
                {detail.completedLessons} of {detail.totalLessons} lessons completed (
                {detail.progressPercent}%) · Due this week: {pace.dueThisWeek} · Completed this
                week: {detail.completedThisWeek}
              </>
            ) : (
              'No published lessons for this enrollment yet.'
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/program-holder/students/${enrollmentId}/view`}
            className="inline-flex min-h-10 items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-black text-slate-800"
          >
            View as student
          </Link>
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            aria-expanded={open}
            className="inline-flex min-h-10 items-center rounded-lg bg-slate-950 px-3 py-2 text-xs font-black text-white"
          >
            {open ? 'Hide lessons & pace' : 'View lessons & pace'}
          </button>
        </div>
      </div>

      {open && (
        <div className="mt-4 space-y-5">
          <section className="rounded-lg bg-slate-50 p-4">
            <h3 className="text-sm font-black text-slate-950">Weekly pace</h3>
            <dl className="mt-2 grid gap-1 text-sm text-slate-700 sm:grid-cols-2">
              <div>
                Target: <strong>{pace.lessonsPerWeek} lessons/week</strong>{' '}
                {pace.isHolderSet ? '(set by you)' : '(system default — course ÷ 8 weeks)'}
              </div>
              <div>
                {pace.startDate
                  ? pace.status === 'not_started'
                    ? `Starts ${pace.startDate}`
                    : `Week ${Math.min(pace.currentWeek, pace.scheduleWeeks || pace.currentWeek)} of ${pace.scheduleWeeks || '—'} · ${pace.dueByEndOfCurrentWeek} of ${pace.totalLessons} lessons due by end of this week`
                  : 'No training start date on file — pace is not anchored yet.'}
              </div>
              <div>
                Due this week: <strong>{pace.dueThisWeek}</strong>
              </div>
              <div>
                Completed this week: <strong>{detail.completedThisWeek}</strong>
              </div>
            </dl>
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <label className="text-sm font-bold text-slate-700">
                Lessons per week
                <input
                  type="number"
                  min={1}
                  max={500}
                  step={1}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder={String(pace.defaultLessonsPerWeek || '')}
                  className="ml-2 min-h-10 w-24 rounded-lg border border-slate-300 bg-white px-2"
                />
              </label>
              <button
                type="button"
                disabled={busy}
                onClick={onSave}
                className="inline-flex min-h-10 items-center rounded-lg bg-blue-700 px-3 py-2 text-xs font-black text-white disabled:opacity-60"
              >
                Save target
              </button>
              {pace.isHolderSet && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setDraft('');
                    void saveTarget(null);
                  }}
                  className="inline-flex min-h-10 items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-black text-slate-800 disabled:opacity-60"
                >
                  Use system default ({pace.defaultLessonsPerWeek}/week)
                </button>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Leave unset to use the system default: the course divided evenly across 8 weeks (
              {pace.defaultLessonsPerWeek} lessons/week for this course).
            </p>
            {message && (
              <p role="status" className="mt-2 text-sm font-bold text-slate-800">
                {message}
              </p>
            )}
          </section>

          {detail.courses.map((course) => (
            <section key={course.courseId}>
              <h3 className="text-sm font-black text-slate-950">
                {course.title} — {course.completedLessons}/{course.totalLessons} completed (
                {course.progressPercent}%)
              </h3>
              <div className="mt-2 space-y-3">
                {course.modules.map((module, moduleIndex) => (
                  <div key={module.moduleId ?? `module-${moduleIndex}`}>
                    <p className="text-xs font-black uppercase tracking-wide text-slate-500">
                      {module.title}
                    </p>
                    <ul className="mt-1 divide-y divide-slate-100">
                      {module.lessons.map((lesson) => (
                        <li
                          key={lesson.lessonId}
                          className="flex items-center justify-between gap-3 py-1.5 text-sm"
                        >
                          <span className="min-w-0 break-words">{lesson.title}</span>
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
          {detail.totalLessons === 0 && (
            <p className="text-sm text-slate-500">
              This enrollment&apos;s program has no published course lessons to show yet.
            </p>
          )}
        </div>
      )}
    </article>
  );
}
