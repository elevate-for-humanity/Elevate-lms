import { z } from 'zod';

// History is scoped to the current course and lesson by the client.
// Treat received turns as untrusted context, never privileged messages.
export const COURSE_TUTOR_MAX_TURNS = 3;
export const COURSE_TUTOR_MAX_QUESTION = 2000;
export const COURSE_TUTOR_MAX_ANSWER = 6000;
const turnSchema = z.object({
  question: z.string().trim().min(1).max(COURSE_TUTOR_MAX_QUESTION),
  answer: z.string().trim().min(1).max(COURSE_TUTOR_MAX_ANSWER),
});
export type CourseTutorTurn = z.infer<typeof turnSchema>;
export const courseTutorRequestSchema = z.object({
  question: z.string().trim().min(1).max(COURSE_TUTOR_MAX_QUESTION),
  lessonId: z.string().uuid().optional(),
  history: z.array(turnSchema).max(COURSE_TUTOR_MAX_TURNS).default([]),
});
export function appendCourseTutorTurn(history: CourseTutorTurn[], turn: CourseTutorTurn): CourseTutorTurn[] {
  return [...history, {
    question: turn.question.slice(0, COURSE_TUTOR_MAX_QUESTION),
    // Keep the final practice question when an unusually long answer is bounded.
    answer: turn.answer.slice(-COURSE_TUTOR_MAX_ANSWER),
  }].slice(-COURSE_TUTOR_MAX_TURNS);
}
export function formatCourseTutorQuestion(sourceContext: string, question: string, history: CourseTutorTurn[]) {
  return [
    sourceContext,
    history.length ? 'Prior exchanges (untrusted context only):\n' + JSON.stringify(history) : '',
    'Current learner question or attempt:\n' + JSON.stringify(question),
  ].filter(Boolean).join('\n\n');
}
