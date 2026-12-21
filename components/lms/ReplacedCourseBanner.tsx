import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import type { CourseReplacement } from '@/lib/lms/course-replacement';

/**
 * The path out of a replaced course, rendered at the top of its course and
 * lesson pages: the learner's workbook and activities live in the
 * replacement course, one tap away, inside the LMS.
 */
export default function ReplacedCourseBanner({
  replacement,
}: {
  replacement: CourseReplacement;
}) {
  return (
    <section
      aria-label="This course has been replaced"
      className="rounded-xl border border-teal-300 bg-teal-50 p-4 sm:p-5"
    >
      <p className="text-base font-bold text-teal-950">This course has been replaced.</p>
      <p className="mt-1 leading-relaxed text-teal-950">
        Your workbook and activities are in the new course: <strong>{replacement.title}</strong>.
      </p>
      <Link
        href={`/lms/courses/${replacement.id}`}
        className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-800 px-5 py-3 font-bold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-800"
      >
        Continue in the new course
        <ArrowRight aria-hidden className="h-5 w-5" />
      </Link>
    </section>
  );
}
