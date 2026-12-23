/**
 * Structured lesson content contract — instruction kept separate from
 * assessment (Elizabeth's Intuit Bookkeeping fix, Dec 22, 2026).
 *
 * This is the target shape the curriculum generator / persisted authored
 * upgrade compiles into course_lessons.content_json:
 *
 *   title → objectives → instruction (video + explanation)
 *   → worked example WITH solution → a DIFFERENT independent practice
 *   problem → answer field → submit/save → feedback
 *   → the existing multiple-choice assessment → complete → next lesson.
 *
 * Answer protection: PracticeExercise intentionally carries NO correct
 * answer. Answer keys stay server-side and are released only under the
 * assessment policy after submission. Nothing in this module may be used
 * to ship an expected answer to the learner client before submission —
 * in particular, an exercise's deliverable prompt (what the student must
 * produce) must never contain the worked solution.
 */

export interface PracticeExercise {
  id: string;
  instructions: string;
  question: string;
  responseType: 'text' | 'number' | 'multiple-choice';
  options?: string[];
}

export interface StructuredLesson {
  objectives: string[];
  instruction: string;
  workedExample: {
    problem: string;
    explanation: string;
    solution: string;
  };
  independentPractice: PracticeExercise[];
}
