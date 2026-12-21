/**
 * Deterministic rotation for knowledge-check presentations.
 *
 * The stored lesson experience is canonical: attempt 0 always presents the
 * authored question and option order. Every later attempt rotates both the
 * question order and each question's option order with a seeded shuffle, so a
 * retake never hands back the identical sequence (the defect behind "the
 * self-check gives me the exact same question"). The correct index is remapped
 * into the rotated option order, so scoring a rotated presentation against its
 * own remapped key is exact.
 *
 * The same seed (interaction id + attempts already recorded) is used on the
 * serve path (GET) and the scoring path (POST), which keeps the presentation
 * a learner saw identical to the key the server scores against.
 */

export type RotatableQuestion = {
  question: string;
  options: string[];
  correct?: number;
  correctAnswer?: number;
  [key: string]: unknown;
};

/** FNV-1a hash so a stable string seed key becomes a numeric shuffle seed. */
function hashSeed(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** mulberry32: small deterministic PRNG, stable across runtimes. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffledIndices(length: number, random: () => number): number[] {
  const indices = Array.from({ length }, (_, index) => index);
  for (let index = indices.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    const held = indices[index]!;
    indices[index] = indices[swap]!;
    indices[swap] = held;
  }
  return indices;
}

function normalizedAttempt(attempt: number): number {
  return Number.isInteger(attempt) && attempt > 0 ? attempt : 0;
}

/**
 * Rotate a list of options (any item type) for the given attempt.
 * Attempt 0 is the identity order.
 */
export function rotateOptionOrder<T>(options: T[], attempt: number, seedKey: string): T[] {
  if (!Array.isArray(options) || options.length < 2) return options;
  const normalized = normalizedAttempt(attempt);
  if (normalized === 0) return options;
  const random = seededRandom(hashSeed(`${seedKey}:${normalized}`));
  return shuffledIndices(options.length, random).map((source) => options[source]!);
}

export type KnowledgeCheckRotation<T> = {
  questions: T[];
  /** Rotated question position -> canonical question index. */
  questionOrder: number[];
  /** Per rotated question: rotated option position -> canonical option index. */
  optionOrders: number[][];
};

/**
 * Rotate with the index mapping exposed, for clients that collect answers
 * against the rotated presentation and must translate them back to canonical
 * indices before submitting (the lesson quick check scores server-side
 * against the canonical question bank).
 */
export function rotateKnowledgeChecksWithMapping<T extends RotatableQuestion>(
  questions: T[],
  attempt: number,
  seedKey: string,
): KnowledgeCheckRotation<T> {
  const identity: KnowledgeCheckRotation<T> = {
    questions,
    questionOrder: (questions ?? []).map((_, index) => index),
    optionOrders: (questions ?? []).map((question) =>
      (Array.isArray(question.options) ? question.options : []).map((_, index) => index),
    ),
  };
  if (!Array.isArray(questions) || questions.length === 0) return identity;
  const normalized = normalizedAttempt(attempt);
  if (normalized === 0) return identity;
  const random = seededRandom(hashSeed(`${seedKey}:${normalized}`));
  const questionOrder = shuffledIndices(questions.length, random);
  const optionOrders: number[][] = [];
  const rotated = questionOrder.map((sourceIndex) => {
    const question = questions[sourceIndex]!;
    const options = Array.isArray(question.options) ? question.options : [];
    if (options.length < 2) {
      optionOrders.push(options.map((_, index) => index));
      return question;
    }
    const optionOrder = shuffledIndices(options.length, random);
    optionOrders.push(optionOrder);
    const correctRaw = Number(question.correct ?? question.correctAnswer);
    const next: Record<string, unknown> = {
      ...question,
      options: optionOrder.map((optionIndex) => options[optionIndex]!),
    };
    if (Number.isInteger(correctRaw) && correctRaw >= 0 && correctRaw < options.length) {
      const remapped = optionOrder.indexOf(correctRaw);
      if ('correct' in question || !('correctAnswer' in question)) next.correct = remapped;
      if ('correctAnswer' in question) next.correctAnswer = remapped;
    }
    return next as T;
  });
  return { questions: rotated, questionOrder, optionOrders };
}

/**
 * Rotate question order and each question's option order for the given
 * attempt, remapping the correct index so it still points at the same answer
 * text. Attempt 0 returns the canonical presentation untouched.
 */
export function rotateKnowledgeChecks<T extends RotatableQuestion>(
  questions: T[],
  attempt: number,
  seedKey: string,
): T[] {
  return rotateKnowledgeChecksWithMapping(questions, attempt, seedKey).questions;
}
