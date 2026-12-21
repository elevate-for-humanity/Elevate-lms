/**
 * Teaching deck for AITeachingPlayer (Phase 2).
 *
 * Builds the player's slide deck from the Phase 1 source-bound teaching-script
 * assembler (lib/video/teaching-script.ts): the assembler's scenes map to
 * slides 1:1, and each slide's narration is that scene's teaching dialogue —
 * never the raw lesson body read aloud.
 *
 * Source-bound and presentation-only: this module invents nothing, calls no
 * model, and touches no progress/completion state. When a lesson's authored
 * parts cannot yield both a worked example and a guided walkthrough, the
 * builder returns null and the caller keeps its existing body-split slides.
 */
import {
  buildTeachingScenes,
  hasTeachingDeckParts,
  teachingScriptPartsFromExperience,
  type TeachingSceneKind,
  type TeachingScriptParts,
} from '@/lib/video/teaching-script';

export type TeachingDeckSlideKind = TeachingSceneKind | 'body';

export interface TeachingDeckSlide {
  title: string;
  narration: string;
  kind: TeachingDeckSlideKind;
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/** Map assembler scenes to player slides, 1:1 and in teaching order. */
export function teachingDeckSlidesFromParts(
  parts: TeachingScriptParts,
): TeachingDeckSlide[] | null {
  if (!hasTeachingDeckParts(parts)) return null;
  const slides = buildTeachingScenes(parts)
    .filter((teachingScene) => teachingScene.narration)
    .map((teachingScene) => ({
      title: teachingScene.title,
      narration: teachingScene.narration,
      kind: teachingScene.kind as TeachingDeckSlideKind,
    }));
  return slides.length ? slides : null;
}

export interface TeachingDeckInput {
  /** The lesson's content_json.experience object (or a container carrying one). */
  experience: unknown;
  title: string;
  objectives?: unknown;
  /** Lesson-level quiz questions, used only when the experience carries no knowledgeChecks. */
  quizQuestions?: unknown;
}

function knowledgeChecksFromQuizQuestions(quizQuestions: unknown): Array<{ question: string }> {
  if (!Array.isArray(quizQuestions)) return [];
  return quizQuestions
    .map((question) => {
      const row =
        question && typeof question === 'object' && !Array.isArray(question)
          ? (question as Record<string, unknown>)
          : {};
      return {
        question: clean(row.question) || clean(row.question_text) || clean(row.prompt),
      };
    })
    .filter((check) => check.question);
}

/**
 * Build the teaching deck for a lesson from its authored experience parts.
 * Returns null when the parts cannot yield a worked example + walkthrough, so
 * the caller falls back to its existing slides.
 */
export function buildTeachingDeckSlides(input: TeachingDeckInput): TeachingDeckSlide[] | null {
  const parts = teachingScriptPartsFromExperience(input.experience, {
    title: input.title,
    learningObjectives: input.objectives,
  });
  if (!parts.knowledgeChecks?.length) {
    const checks = knowledgeChecksFromQuizQuestions(input.quizQuestions);
    if (checks.length) parts.knowledgeChecks = checks;
  }
  return teachingDeckSlidesFromParts(parts);
}

/**
 * The deck the player should show: the teaching deck when the lesson's
 * authored parts support one, otherwise the caller's existing (body-split /
 * reading-guide) slides, tagged as body slides so the fallback is explicit.
 */
export function teachingDeckOrFallback<T extends { title: string; narration: string }>(
  input: TeachingDeckInput,
  fallbackSlides: T[],
): Array<T & { kind: TeachingDeckSlideKind }> {
  const deck = buildTeachingDeckSlides(input);
  if (deck) return deck as Array<T & { kind: TeachingDeckSlideKind }>;
  return fallbackSlides.map((slide) => ({ ...slide, kind: 'body' as const }));
}
