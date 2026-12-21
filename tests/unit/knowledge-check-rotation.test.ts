import { describe, expect, it } from 'vitest';
import {
  rotateKnowledgeChecks,
  rotateKnowledgeChecksWithMapping,
  rotateOptionOrder,
  type RotatableQuestion,
} from '@/lib/course-factory/knowledge-check-rotation';

const questions: RotatableQuestion[] = [
  {
    question: 'What is the accounting equation?',
    options: ['Revenue - Expenses = Profit', 'Assets = Liabilities + Equity', 'Debits = Credits', 'Cash In - Cash Out = Balance'],
    correct: 1,
    explanation: 'Assets = Liabilities + Equity.',
  },
  {
    question: 'Which account type is increased by a debit?',
    options: ['Revenue', 'Liability', 'Asset', 'Equity'],
    correct: 2,
    explanation: 'Assets increase with a debit.',
  },
  {
    question: 'A business purchases supplies for $200 cash. Which accounts are affected?',
    options: ['Supplies (debit) and Cash (credit)', 'Cash (debit) and Supplies (credit)', 'Supplies (debit) and Accounts Payable (credit)', 'Expense (debit) and Revenue (credit)'],
    correct: 0,
    explanation: 'Supplies is debited and Cash is credited.',
  },
  {
    question: 'In double-entry bookkeeping, every transaction affects at least how many accounts?',
    options: ['One', 'Two', 'Three', 'Four'],
    correct: 1,
    explanation: 'At least two accounts.',
  },
  {
    question: 'Which of the following is a liability account?',
    options: ['Cash', 'Accounts Receivable', 'Accounts Payable', 'Office Supplies'],
    correct: 2,
    explanation: 'Accounts Payable is a liability.',
  },
];

function correctText(question: RotatableQuestion): string {
  return question.options[Number(question.correct ?? question.correctAnswer)]!;
}

describe('knowledge-check rotation', () => {
  it('attempt 0 returns the canonical presentation untouched', () => {
    const rotated = rotateKnowledgeChecks(questions, 0, 'lesson-kc');
    expect(rotated.map((q) => q.question)).toEqual(questions.map((q) => q.question));
    rotated.forEach((rotatedQuestion, index) => {
      expect(rotatedQuestion.options).toEqual(questions[index]!.options);
      expect(rotatedQuestion.correct).toBe(questions[index]!.correct);
    });
  });

  it('later attempts change the question order or the option order', () => {
    const canonical = JSON.stringify(questions.map((q) => [q.question, q.options]));
    for (const attempt of [1, 2, 3]) {
      const rotated = rotateKnowledgeChecks(questions, attempt, 'lesson-kc');
      expect(JSON.stringify(rotated.map((q) => [q.question, q.options]))).not.toBe(canonical);
    }
    const attempt1 = JSON.stringify(rotateKnowledgeChecks(questions, 1, 'lesson-kc'));
    const attempt2 = JSON.stringify(rotateKnowledgeChecks(questions, 2, 'lesson-kc'));
    expect(attempt1).not.toBe(attempt2);
  });

  it('is deterministic for the same attempt and seed', () => {
    expect(rotateKnowledgeChecks(questions, 2, 'lesson-kc')).toEqual(
      rotateKnowledgeChecks(questions, 2, 'lesson-kc'),
    );
  });

  it('remaps the correct index so it still points at the same answer text', () => {
    for (const attempt of [1, 2, 3, 4, 5]) {
      const rotated = rotateKnowledgeChecks(questions, attempt, 'lesson-kc');
      expect(rotated).toHaveLength(questions.length);
      for (const rotatedQuestion of rotated) {
        const canonical = questions.find((q) => q.question === rotatedQuestion.question)!;
        expect(correctText(rotatedQuestion)).toBe(correctText(canonical));
        expect([...rotatedQuestion.options].sort()).toEqual([...canonical.options].sort());
      }
    }
  });

  it('supports correctAnswer-shaped questions', () => {
    const shaped = questions.map((q) => {
      const { correct, ...rest } = q;
      return { ...rest, correctAnswer: correct };
    });
    const rotated = rotateKnowledgeChecks(shaped, 1, 'lesson-kc');
    for (const rotatedQuestion of rotated) {
      const canonical = shaped.find((q) => q.question === rotatedQuestion.question)!;
      expect(rotatedQuestion.options[rotatedQuestion.correctAnswer!]!).toBe(
        canonical.options[canonical.correctAnswer!]!,
      );
    }
  });

  it('scoring a rotated presentation against its remapped key is exact', () => {
    // Mirrors scoreAttempt's knowledge-check branch: responses are compared
    // to each presented question's (remapped) correct index.
    for (const attempt of [1, 2, 3]) {
      const rotated = rotateKnowledgeChecks(questions, attempt, 'lesson-kc');
      const perfectResponses = rotated.map((q) => Number(q.correct));
      const missed = rotated.filter((q, index) => perfectResponses[index] !== Number(q.correct));
      expect(missed).toHaveLength(0);
      const score = Math.round(((rotated.length - missed.length) / rotated.length) * 100);
      expect(score).toBe(100);
      // Answering with the canonical indices (the order the learner never
      // saw) must not accidentally score as a pass on every question.
      const canonicalResponses = rotated.map(
        (q) => questions.find((c) => c.question === q.question)!.correct!,
      );
      const canonicalMissed = rotated.filter(
        (q, index) => canonicalResponses[index] !== Number(q.correct),
      );
      expect(canonicalMissed.length).toBeGreaterThan(0);
    }
  });

  it('exposes a mapping that translates rotated answers back to canonical indices', () => {
    const rotation = rotateKnowledgeChecksWithMapping(questions, 2, 'lesson-kc');
    rotation.questions.forEach((rotatedQuestion, rotatedIndex) => {
      const canonicalIndex = rotation.questionOrder[rotatedIndex]!;
      const canonical = questions[canonicalIndex]!;
      expect(rotatedQuestion.question).toBe(canonical.question);
      rotatedQuestion.options.forEach((option, rotatedOptionIndex) => {
        const canonicalOptionIndex = rotation.optionOrders[rotatedIndex]![rotatedOptionIndex]!;
        expect(canonical.options[canonicalOptionIndex]).toBe(option);
      });
      // The learner picks the correct answer in the rotated presentation;
      // translated back it is the canonical correct index.
      const chosenRotated = Number(rotatedQuestion.correct);
      expect(rotation.optionOrders[rotatedIndex]![chosenRotated]).toBe(canonical.correct);
    });
  });

  it('rotateOptionOrder keeps the same items and changes order on later attempts', () => {
    const options = [
      { text: 'First', isCorrect: true },
      { text: 'Second', isCorrect: false },
      { text: 'Third', isCorrect: false },
      { text: 'Fourth', isCorrect: false },
    ];
    expect(rotateOptionOrder(options, 0, 'lesson-scenario')).toEqual(options);
    const rotated = rotateOptionOrder(options, 1, 'lesson-scenario');
    expect([...rotated.map((o) => o.text)].sort()).toEqual(
      [...options.map((o) => o.text)].sort(),
    );
    expect(rotated.find((o) => o.isCorrect)?.text).toBe('First');
    expect(JSON.stringify(rotated)).not.toBe(JSON.stringify(options));
  });
});
