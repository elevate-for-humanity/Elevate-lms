import Link from 'next/link';
import type { loadLessonAssessmentResults } from '@/lib/lms/lesson-assessment-results';

type Result = Awaited<ReturnType<typeof loadLessonAssessmentResults>>[number];

function stateCopy(result: Result): string | null {
  // Dec 7, 2026: assigned assessments used to render as attemptable links
  // even when they could not be attempted — an unpublished lesson in an
  // active enrollment, a saved assessment with zero questions, or a
  // GMetrix practice exam whose questions live on GMetrix. Each now shows
  // its honest state instead of an empty assessment shell.
  if (!result.released) {
    return 'Not yet released — this assessment is part of your course, but your instructor has not released it yet.';
  }
  if (result.externalProvider) {
    return `Practice exam on ${result.externalProvider} — this assessment runs on ${result.externalProvider}, not inside Elevate. Open the lesson for the route to it.`;
  }
  if (!result.hasQuestions) {
    return 'Questions not yet available — this assessment has been assigned, but its questions have not been added yet.';
  }
  return null;
}

export function LessonAssessmentResults({ results }: { results: Result[] }) {
  if (!results.length) return null;
  return (
    <section className="mb-6 rounded-2xl border border-slate-200 bg-white p-5">
      <h2 className="text-xl font-bold text-slate-950">Lesson checkpoints &amp; exams</h2>
      <p className="mt-2 text-sm text-slate-600">
        These assessments are part of your course lessons. Open the lesson to complete its required
        instruction and assessment.
      </p>
      <ul className="mt-4 divide-y divide-slate-200">
        {results.map((result) => {
          const state = stateCopy(result);
          return (
            <li key={result.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="min-w-0">
                <Link
                  href={`/lms/courses/${result.course_id}/lessons/${result.id}`}
                  className="font-bold text-blue-700 underline"
                >
                  {result.title}
                </Link>
                {state ? (
                  <span className="mt-1 block text-sm font-medium text-amber-800">{state}</span>
                ) : null}
                {!state && result.passing_score != null ? (
                  <span className="mt-1 block text-sm text-slate-600">
                    Passing score: {result.passing_score}%
                  </span>
                ) : null}
              </span>
              <span className="text-sm text-slate-700">
                {state
                  ? 'Not available yet'
                  : result.bestScore === null
                    ? 'Not attempted'
                    : `Best score: ${result.bestScore}% · ${result.passed ? 'Passed' : 'Review required'} · ${result.attempts} attempt(s)`}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
