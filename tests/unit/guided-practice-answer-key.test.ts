/**
 * Answer-key guard for guided practice: an exercise whose `expectedArtifact`
 * holds the worked solution ("Correct: ...") must never surface that text as
 * the pre-submission deliverable label, and the entry layout the client
 * renders must match the layout the completion-only scorer expects.
 */
import { describe, expect, it } from 'vitest';
import {
  exerciseToGuidedPracticeInteraction,
  guidedPracticeDeliverable,
  guidedPracticeEntryCount,
  isAnswerKeyText,
  scoreGuidedPracticeAttempt,
} from '@/lib/lms/guided-practice';

const keyExercise = {
  id: 'nail-care-practice',
  title: 'Decide the service',
  instructions: ['Review the client presentation.', 'Record the service decision and why.'],
  expectedArtifact:
    'Correct: Protect the surrounding living tissue and the nail’s surrounding barrier during cosmetic care. Do not aggressively cut living skin.',
};

const deliverableExercise = {
  id: 'invoice-practice',
  title: 'Record the invoice',
  instructions: ['Open the sales ledger.', 'Enter the $750 invoice once.'],
  expectedArtifact: 'A balanced ledger entry for the $750 invoice.',
};

describe('isAnswerKeyText', () => {
  it('flags worked-solution lead-ins', () => {
    expect(isAnswerKeyText('Correct: Cash = Asset (Balance Sheet)')).toBe(true);
    expect(isAnswerKeyText('Correct response: You must defer the service.')).toBe(true);
    expect(isAnswerKeyText('Correct. Identify the refrigerant, then inspect the appliance.')).toBe(true);
    expect(isAnswerKeyText('The correct answer is the second option.')).toBe(true);
    expect(isAnswerKeyText('Answer: 42 units')).toBe(true);
  });

  it('leaves genuine deliverable descriptions alone', () => {
    expect(isAnswerKeyText('A balanced ledger entry for the $750 invoice.')).toBe(false);
    expect(isAnswerKeyText('A completed evidence record demonstrating the lesson objective.')).toBe(false);
    expect(isAnswerKeyText('Correctly completed worksheet with all six factors cited.')).toBe(false);
  });
});

describe('guidedPracticeDeliverable answer-key guard', () => {
  it('suppresses a key stored in expectedArtifact', () => {
    expect(guidedPracticeDeliverable(keyExercise)).toBeNull();
  });

  it('keeps a genuine deliverable description', () => {
    expect(guidedPracticeDeliverable(deliverableExercise)).toBe(
      'A balanced ledger entry for the $750 invoice.',
    );
  });

  it('keeps the key out of the learner interaction payload', () => {
    const interaction = exerciseToGuidedPracticeInteraction('lesson-1', keyExercise, 0);
    expect(interaction.data.expectedArtifact).toBeNull();
    expect(JSON.stringify(interaction.data)).not.toContain('Correct:');
  });

  it('keeps client and scorer entry layouts identical for a guarded exercise', () => {
    const interaction = exerciseToGuidedPracticeInteraction('lesson-1', keyExercise, 0);
    const clientEntries = Math.max(
      1,
      interaction.data.steps.length + (interaction.data.expectedArtifact ? 1 : 0),
    );
    expect(guidedPracticeEntryCount(keyExercise)).toBe(clientEntries);
    const result = scoreGuidedPracticeAttempt(['presentation noted', 'defer the service'], keyExercise);
    expect(result.completed).toBe(true);
  });
});
