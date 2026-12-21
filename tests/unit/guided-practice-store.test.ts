/**
 * Guided practice store (Teaching Phase 2, Item 1): the Zod schema, the
 * exercise → interaction conversion, and the completion-only scorer that
 * back the in-lesson workspace's interaction_progress rows.
 */
import { describe, expect, it } from 'vitest';
import {
  GUIDED_PRACTICE_INTERACTION_TYPE,
  GuidedPracticeAttemptSchema,
  exerciseToGuidedPracticeInteraction,
  experienceToGuidedPracticeInteractions,
  guidedPracticeInteractionId,
  scoreGuidedPracticeAttempt,
} from '@/lib/lms/guided-practice';

const courseId = '11111111-1111-4111-8111-111111111111';
const lessonId = '22222222-2222-4222-8222-222222222222';

const exercise = {
  id: 'invoice-practice',
  title: 'Record the invoice',
  instructions: ['Open the sales ledger.', 'Enter the $750 invoice once.', 'Check the totals balance.'],
  workedExample: 'For example, a $750 invoice is recorded once, as revenue…',
  expectedArtifact: 'A balanced ledger entry for the $750 invoice.',
};

describe('guided-practice Zod schema', () => {
  it('accepts a guided-practice attempt with free-text step entries', () => {
    const parsed = GuidedPracticeAttemptSchema.safeParse({
      courseId,
      lessonId,
      interactionId: 'lesson-1-exercise-invoice-practice',
      interactionType: 'guided-practice',
      responses: ['Opened the ledger.', 'Entered $750 once.', 'Totals balance.', 'Ledger entry attached.'],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.interactionType).toBe(GUIDED_PRACTICE_INTERACTION_TYPE);
  });

  it('rejects other interaction types and numeric (knowledge-check style) responses', () => {
    expect(
      GuidedPracticeAttemptSchema.safeParse({
        courseId, lessonId, interactionId: 'x', interactionType: 'knowledge-check', responses: ['a'],
      }).success,
    ).toBe(false);
    expect(
      GuidedPracticeAttemptSchema.safeParse({
        courseId, lessonId, interactionId: 'x', interactionType: 'guided-practice', responses: [0, 1],
      }).success,
    ).toBe(false);
    expect(
      GuidedPracticeAttemptSchema.safeParse({
        courseId, lessonId, interactionId: 'x', interactionType: 'guided-practice', responses: [],
      }).success,
    ).toBe(false);
  });
});

describe('experienceToGuidedPracticeInteractions', () => {
  it('maps an exercise with steps + workedExample to a guided-practice interaction', () => {
    const interactions = experienceToGuidedPracticeInteractions('lesson-1', { exercises: [exercise] }, []);
    expect(interactions).toHaveLength(1);
    const [interaction] = interactions;
    expect(interaction.type).toBe('guided-practice');
    expect(interaction.id).toBe('lesson-1-exercise-invoice-practice');
    expect(interaction.title).toBe('Record the invoice');
    expect(interaction.data.steps).toEqual(exercise.instructions);
    expect(interaction.data.workedExample).toBe(exercise.workedExample);
    expect(interaction.data.expectedArtifact).toBe(exercise.expectedArtifact);
    expect(interaction.data.savedAnswers).toEqual([]);
    expect(interaction.completed).toBe(false);
  });

  it('falls back to the exercise index when the exercise has no authored id', () => {
    expect(guidedPracticeInteractionId('lesson-9', { title: 'No id' }, 2)).toBe('lesson-9-exercise-2');
  });

  it('restores a returning student’s saved entries, completion, and attempts from their row', () => {
    const saved = ['Opened it.', 'Entered it.', 'Checked it.', 'Entry done.'];
    const interaction = exerciseToGuidedPracticeInteraction('lesson-1', exercise, 0, {
      interaction_id: 'lesson-1-exercise-invoice-practice',
      answers: saved,
      completed: true,
      score: 100,
      attempts: 2,
    });
    expect(interaction.data.savedAnswers).toEqual(saved);
    expect(interaction.completed).toBe(true);
    expect(interaction.score).toBe(100);
    expect(interaction.attempts).toBe(2);
  });

  it('produces no interactions when the lesson authors no exercises', () => {
    expect(experienceToGuidedPracticeInteractions('lesson-1', {}, [])).toEqual([]);
    expect(experienceToGuidedPracticeInteractions('lesson-1', { exercises: [] }, [])).toEqual([]);
  });
});

describe('guided-practice completion-only scorer', () => {
  it('marks complete only when every step entry and the deliverable carry work', () => {
    const scored = scoreGuidedPracticeAttempt(
      ['Opened the ledger.', 'Entered $750 once.', 'Totals balance.', 'Balanced entry.'],
      exercise,
    );
    expect(scored.completed).toBe(true);
    expect(scored.score).toBe(100);
    expect(scored.weakObjectives).toEqual([]);
  });

  it('does not complete an empty submission', () => {
    const scored = scoreGuidedPracticeAttempt(['', '   ', '', ''], exercise);
    expect(scored.completed).toBe(false);
    expect(scored.score).toBe(0);
  });

  it('saves partial work as an incomplete draft, not a completion', () => {
    const scored = scoreGuidedPracticeAttempt(['Opened the ledger.', '', '', ''], exercise);
    expect(scored.completed).toBe(false);
    expect(scored.score).toBe(25);
  });

  it('does not complete when only the deliverable is filled but steps are empty', () => {
    const scored = scoreGuidedPracticeAttempt(['', '', '', 'Balanced entry.'], exercise);
    expect(scored.completed).toBe(false);
  });

  it('completes a steps-only exercise (no deliverable) when every step has work', () => {
    const stepsOnly = { title: 'Steps only', instructions: ['Do it.', 'Check it.'] };
    expect(scoreGuidedPracticeAttempt(['Did it.', 'Checked.'], stepsOnly).completed).toBe(true);
    expect(scoreGuidedPracticeAttempt(['Did it.', ''], stepsOnly).completed).toBe(false);
  });
});
