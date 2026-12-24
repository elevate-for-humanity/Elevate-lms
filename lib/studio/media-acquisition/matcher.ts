import { mediaMatchTerms, scoreLicensedMediaMatch } from '@/lib/media/licensed-course-media';
import type { MediaCandidate } from './types';

/** Scene stages that demonstrate a physical skill. Stock can only serve
 * these when it actually shows the taught action in motion — the same
 * standard the scene-assignment gate applies downstream (practical scenes
 * never fill from a still or a keyword-only match). */
export const PRACTICAL_STAGES = new Set([
  'demonstration',
  'guided_practice',
  'independent_practice',
  'mistake_and_correction',
]);

export function isPracticalStage(stage: string | undefined): boolean {
  return PRACTICAL_STAGES.has(String(stage ?? '').trim().toLowerCase());
}

/** Deterministic query ladder for a scene requirement: widest topical
 * phrase first, narrowing to the core action terms. Provider search is
 * itself a relevance engine; the ladder exists so a scene whose literal
 * wording is highly specific (staged split-screens, on-screen labels) still
 * gets searched by its underlying taught action. */
export function deriveSceneQueries(visualRequirement: string): string[] {
  const terms = mediaMatchTerms(visualRequirement);
  const variants = [
    terms.slice(0, 6).join(' '),
    terms.slice(0, 4).join(' '),
    terms.slice(0, 3).join(' '),
    terms.slice(0, 2).join(' '),
  ].filter((value, index, all) => value.length > 0 && all.indexOf(value) === index);
  return variants;
}

export type SceneMatch = {
  candidate: MediaCandidate;
  score: number;
  reasons: string[];
};

/**
 * Pick the best distinct candidate for a scene, or null when nothing clears
 * the bar. The bar is the platform's own: scoreLicensedMediaMatch against
 * the requirement text (the same scorer recommendLicensedMediaForCourse
 * uses), with at least two shared content terms — one shared word is a
 * coincidence, not coverage. Practical scenes additionally require video.
 * Candidates already used for another scene of the course are ineligible:
 * one licensed item never covers two scenes.
 */
export function matchSceneCandidates(input: {
  visualRequirement: string;
  stage?: string;
  candidates: MediaCandidate[];
  usedItemIds: ReadonlySet<string>;
}): SceneMatch | null {
  const practical = isPracticalStage(input.stage);
  const scored = input.candidates
    .filter((candidate) => !input.usedItemIds.has(`${candidate.provider}:${candidate.providerItemId}`))
    .filter((candidate) => !practical || candidate.kind === 'video')
    .map((candidate) => {
      const result = scoreLicensedMediaMatch(input.visualRequirement, candidate.title);
      return { candidate, score: result.score, reasons: result.reasons };
    })
    .filter((entry) => entry.reasons.length >= 2 && entry.score >= (practical ? 0.3 : 0.15))
    .sort((a, b) => b.score - a.score || a.candidate.providerItemId.localeCompare(b.candidate.providerItemId));
  const best = scored[0];
  if (!best) return null;
  return {
    candidate: { ...best.candidate, score: best.score, matchReasons: best.reasons },
    score: best.score,
    reasons: best.reasons,
  };
}
