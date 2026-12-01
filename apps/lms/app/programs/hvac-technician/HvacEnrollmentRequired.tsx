import Link from 'next/link';
import { siteUrls } from '@/lib/utils/site-urls';

export type HvacModulePreviewLesson = {
  id: string;
  title: string;
  durationMinutes: number | null;
};

export type HvacModulePreview = {
  id: string;
  title: string;
  description: string | null;
  lessons: HvacModulePreviewLesson[];
};

type PreviewRow = Record<string, unknown>;

function asRow(value: unknown): PreviewRow {
  return (value ?? {}) as PreviewRow;
}

/**
 * Build the locked-state preview (published module/lesson titles only) from
 * raw Supabase rows. Lesson bodies are never loaded for the preview.
 */
export function buildHvacModulePreview(
  modules: readonly unknown[] | null | undefined,
  lessons: readonly unknown[] | null | undefined,
): HvacModulePreview[] {
  const lessonRows = (lessons ?? []).map(asRow);
  const models = (modules ?? []).map(asRow).map((module) => {
    const moduleLessons = lessonRows
      .filter((lesson) => String(lesson.module_id) === String(module.id))
      .map((lesson) => ({
        id: String(lesson.id),
        title: String(lesson.title ?? 'Lesson'),
        durationMinutes:
          lesson.duration_minutes == null ? null : Number(lesson.duration_minutes),
        orderIndex: Number(lesson.order_index ?? 0),
      }))
      .sort((a, b) => a.orderIndex - b.orderIndex);
    return {
      id: String(module.id),
      title: String(module.title ?? 'Module'),
      description: module.description ? String(module.description) : null,
      orderIndex: Number(module.order_index ?? 0),
      lessons: moduleLessons,
    };
  });
  models.sort((a, b) => a.orderIndex - b.orderIndex);
  return models.map((module) => ({
    id: module.id,
    title: module.title,
    description: module.description,
    lessons: module.lessons.map((lesson) => ({
      id: lesson.id,
      title: lesson.title,
      durationMinutes: lesson.durationMinutes,
    })),
  }));
}

/**
 * In-place "enrollment required" state for the HVAC course and practice
 * pages. Renders on the same URL for a signed-in learner without an
 * enrollment — never a 404, never a redirect.
 */
export default function HvacEnrollmentRequired({
  courseId,
  title,
  description,
  modules,
  variant,
}: {
  courseId: string;
  title: string;
  description: string | null;
  modules: HvacModulePreview[];
  variant: 'course' | 'practice';
}) {
  const isPractice = variant === 'practice';
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 sm:px-6">
      <div className="mx-auto max-w-3xl">
        <p className="text-sm font-bold uppercase tracking-widest text-slate-500">
          Elevate for Humanity
        </p>
        <h1 className="mt-2 text-3xl font-black text-slate-950">{title}</h1>
        {description ? <p className="mt-3 text-slate-700">{description}</p> : null}
        <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <h2 className="text-2xl font-bold text-slate-950">Enrollment required</h2>
          <p className="mt-3 text-slate-700">
            {isPractice
              ? 'The EPA Section 608 Practice Center is available to learners enrolled in the HVAC Technician course. Enroll below to unlock the Core, Type I, Type II, and Type III practice sections.'
              : 'This course is available to enrolled learners. Enroll below to unlock the full course, including lessons, simulations, and EPA Section 608 preparation.'}
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              href={`/lms/courses/${courseId}/enroll`}
              className="inline-flex min-h-11 items-center rounded-lg bg-cyan-800 px-5 py-3 font-bold text-white"
            >
              Enroll in this course
            </Link>
            <Link
              href={siteUrls.apply}
              className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 px-5 py-3 font-bold text-slate-900"
            >
              Apply to Elevate
            </Link>
          </div>
        </div>
        {modules.length > 0 ? (
          <section className="mt-8" aria-label="Course preview">
            <h2 className="text-xl font-bold text-slate-950">What&apos;s in this course</h2>
            <ul className="mt-4 space-y-4">
              {modules.map((module) => (
                <li
                  key={module.id}
                  className="rounded-2xl border border-slate-200 bg-white p-5"
                >
                  <h3 className="font-bold text-slate-950">{module.title}</h3>
                  {module.description ? (
                    <p className="mt-1 text-sm text-slate-600">{module.description}</p>
                  ) : null}
                  <ul className="mt-3 space-y-1">
                    {module.lessons.map((lesson) => (
                      <li
                        key={lesson.id}
                        className="flex flex-wrap justify-between gap-2 border-t border-slate-100 pt-2 text-sm text-slate-700"
                      >
                        <span>{lesson.title}</span>
                        {lesson.durationMinutes != null ? (
                          <span>{lesson.durationMinutes} min</span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-sm text-slate-600">
              Lesson content unlocks after enrollment.
            </p>
          </section>
        ) : null}
      </div>
    </main>
  );
}
