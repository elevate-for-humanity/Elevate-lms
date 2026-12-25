import { AlertCircle } from 'lucide-react';
import Link from 'next/link';

/**
 * Mandatory-start alert shown to a learner who is enrolled in a current
 * course but has not started any of its theory lessons yet. Rendered only
 * when lib/apprenticeship/course-start-alert finds such a course.
 */
export function CourseStartAlert({
  courseTitle,
  courseHref,
  totalLessons,
  graduation,
}: {
  courseTitle: string;
  courseHref: string;
  totalLessons: number;
  graduation?: {
    theoryHoursOutstanding: number;
    termHoursRemaining: number;
    termHoursRequired: number;
  } | null;
}) {
  if (graduation) {
    return (
      <section
        aria-label="Action required: complete your theory before you graduate"
        className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-5"
      >
        <div className="flex gap-3">
          <AlertCircle className="mt-1 h-6 w-6 shrink-0 text-amber-800" />
          <div>
            <h2 className="text-lg font-bold text-amber-950">
              Complete your theory before you graduate
            </h2>
            <p className="mt-1 text-sm font-semibold leading-6 text-amber-900">
              You are close to finishing your apprenticeship — {graduation.termHoursRemaining}{' '}
              hours left of your {graduation.termHoursRequired}-hour term — but your theory is not
              done. You still have {graduation.theoryHoursOutstanding} theory (RTI) hours
              outstanding, and you must complete the theory lessons and your workbook in{' '}
              {courseTitle} before you can graduate. Start your theory now.
            </p>
            <Link
              href={courseHref}
              className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-amber-800 px-4 py-2.5 text-sm font-bold text-white"
            >
              Start your theory lessons →
            </Link>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Action required: start your course theory lessons"
      className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-5"
    >
      <div className="flex gap-3">
        <AlertCircle className="mt-1 h-6 w-6 shrink-0 text-amber-800" />
        <div>
          <h2 className="text-lg font-bold text-amber-950">
            Start your new course — theory lessons are mandatory
          </h2>
          <p className="mt-1 text-sm font-semibold leading-6 text-amber-900">
            Your course has been updated to {courseTitle}. You have not started any of its{' '}
            {totalLessons} theory lessons yet. Starting your theory lessons is mandatory — begin
            now and keep working through them alongside your shop hours.
          </p>
          <Link
            href={courseHref}
            className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-amber-800 px-4 py-2.5 text-sm font-bold text-white"
          >
            Start your theory lessons →
          </Link>
        </div>
      </div>
    </section>
  );
}
