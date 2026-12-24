/**
 * lib/lms/beauty-station-simulation.ts
 *
 * 3D beauty station lab — the beauty programs' hands-on machine-work
 * simulation, built on the same contract as the HVAC manifold gauge lab
 * (lib/lms/manifold-gauge-simulation.ts) and the generic scenario engine
 * (lib/lms/scenario-simulation.ts):
 *
 * - The authored configuration lives in a lesson's `content_json.experience`
 *   under the `simulation` key, with `simulator: 'beauty-station-3d'` and a
 *   unique `simId` per lab.
 * - The learner works a 3D workstation (components/lms/WorkbookStation3D.tsx,
 *   the same station models the digital workbooks use) rendered by
 *   components/lms/BeautyStationSimulation.tsx: `target` steps ask the
 *   learner to select the correct area of the 3D station (crown, nape,
 *   cuticle, treatment bed…); `decide` steps ask for the judgment call that
 *   belongs at that area.
 * - The learner interactions API (apps/lms/app/api/learner/interactions/
 *   route.ts) surfaces it as the `${lessonSlug}-simulation` interaction and
 *   scores attempts server-side through `scoreBeautyStationAttempt` below,
 *   recording score + completion in `interaction_progress`.
 * - Responses are an array of non-negative integers, one per step, in config
 *   order: a `target` step carries the index of the chosen area in
 *   BEAUTY_PRACTICE_TARGETS[variant]; a `decide` step carries the chosen
 *   option index.
 * - A `decide` step may declare `hardFailOptions`: choosing one ends the
 *   attempt at score 0, mirroring the real-world rule the option breaks
 *   (working on a client who must be referred out, reusing a porous item,
 *   skipping the strand/patch test). Hard-fail messages name the rule.
 *
 * This is a rehearsal of judgment and sequence. It is not practical
 * competency assessment and it is not attendance evidence — the same
 * honesty the workbooks state.
 */

import {
  BEAUTY_PRACTICE_TARGETS,
  type BeautyStationVariant,
} from './beauty-workbook-practice';

export const BEAUTY_STATION_SIMULATOR_KEY = 'beauty-station-3d';

export type BeautyStationTargetStep = {
  kind: 'target';
  id: string;
  title: string;
  prompt: string;
  objective: string;
  /** Area id in BEAUTY_PRACTICE_TARGETS[variant] the learner must select. */
  targetId: string;
  points: number;
};

export type BeautyStationDecideStep = {
  kind: 'decide';
  id: string;
  title: string;
  prompt: string;
  objective: string;
  options: string[];
  correct: number;
  /** Option indices that hard-fail the whole attempt at score 0. */
  hardFailOptions?: number[];
  /** Required when hardFailOptions is set: names the rule the choice breaks. */
  hardFailMessage?: string;
  points: number;
};

export type BeautyStationStep = BeautyStationTargetStep | BeautyStationDecideStep;

export type BeautyStationSimulationConfig = {
  simulator: typeof BEAUTY_STATION_SIMULATOR_KEY;
  /** Unique lab id, e.g. 'barber-station-3d'. */
  simId: string;
  variant: BeautyStationVariant;
  title: string;
  description: string;
  /** One-line scene framing: where the learner is and what the job is. */
  setting: string;
  objectives: string[];
  steps: BeautyStationStep[];
  syllabusTopics: Array<{
    topic: string;
    coverage: 'full' | 'applied' | 'embedded' | 'partial';
    note: string;
  }>;
  instructions: string[];
};

/** Number of response ints an attempt for this config must carry. */
export function beautyStationResponseCount(
  config: BeautyStationSimulationConfig,
): number {
  if (!config || !Array.isArray(config.steps)) return 0;
  return config.steps.length;
}

export type BeautyStationScoreCheck = {
  key: string;
  label: string;
  passed: boolean;
  points: number;
  maxPoints: number;
};

export type BeautyStationScoreResult = {
  score: number;
  completed: boolean;
  weakObjectives: string[];
  feedback: Record<string, unknown>;
};

function isValidConfig(config: BeautyStationSimulationConfig): boolean {
  if (!config || config.simulator !== BEAUTY_STATION_SIMULATOR_KEY) return false;
  const targets = BEAUTY_PRACTICE_TARGETS[config.variant as BeautyStationVariant];
  if (!Array.isArray(targets) || targets.length === 0) return false;
  if (!Array.isArray(config.steps) || config.steps.length === 0) return false;
  if (config.steps.length > 50) return false;
  const targetIds = new Set(targets.map((target) => target.id));
  return config.steps.every((step) => {
    if (step.kind === 'target') {
      return targetIds.has(step.targetId) && step.points > 0;
    }
    if (step.kind === 'decide') {
      return (
        Array.isArray(step.options) &&
        step.options.length >= 2 &&
        Number.isInteger(step.correct) &&
        step.correct >= 0 &&
        step.correct < step.options.length &&
        step.points > 0 &&
        (step.hardFailOptions === undefined ||
          (step.hardFailOptions.every(
            (index) =>
              Number.isInteger(index) && index >= 0 && index < step.options.length,
          ) &&
            typeof step.hardFailMessage === 'string' &&
            step.hardFailMessage.length > 0))
      );
    }
    return false;
  });
}

/**
 * Server-side scorer for a beauty station attempt. Recomputes every judgment
 * from the authored config, so the recorded score never trusts the client's
 * arithmetic. Any hard-fail option chosen scores the attempt 0 and not
 * completed, regardless of the other answers.
 */
export function scoreBeautyStationAttempt(
  config: BeautyStationSimulationConfig,
  responses: number[],
  passingScore: number,
): BeautyStationScoreResult | null {
  if (!isValidConfig(config)) return null;
  const expected = beautyStationResponseCount(config);
  if (!Array.isArray(responses) || responses.length < expected) return null;
  const get = (index: number) => Number(responses[index] ?? 0);
  const targets = BEAUTY_PRACTICE_TARGETS[config.variant];

  // ── Hard fails (score 0) ────────────────────────────────────────────────
  for (const [index, step] of config.steps.entries()) {
    if (step.kind === 'decide' && step.hardFailOptions?.includes(get(index))) {
      return {
        score: 0,
        completed: false,
        weakObjectives: [step.objective],
        feedback: {
          hardFail: step.id,
          message:
            step.hardFailMessage ??
            'That choice breaks a rule this lab is scored on. This attempt cannot pass.',
          checks: [],
        },
      };
    }
  }

  // ── Scored checks ───────────────────────────────────────────────────────
  const checks: BeautyStationScoreCheck[] = [];
  const weakObjectives: string[] = [];
  const miss = (objective: string) => {
    if (!weakObjectives.includes(objective)) weakObjectives.push(objective);
  };
  let earned = 0;
  let total = 0;
  config.steps.forEach((step, index) => {
    total += step.points;
    if (step.kind === 'target') {
      const chosen = targets[get(index)];
      const passed = chosen?.id === step.targetId;
      checks.push({
        key: step.id,
        label: `${step.title}: ${targets.find((t) => t.id === step.targetId)?.label ?? step.targetId}`,
        passed,
        points: passed ? step.points : 0,
        maxPoints: step.points,
      });
      if (passed) earned += step.points;
      else miss(step.objective);
      return;
    }
    const passed = get(index) === step.correct;
    checks.push({
      key: step.id,
      label: step.title,
      passed,
      points: passed ? step.points : 0,
      maxPoints: step.points,
    });
    if (passed) earned += step.points;
    else miss(step.objective);
  });

  const score = total > 0 ? Math.round((earned / total) * 100) : 0;
  return {
    score,
    completed: score >= passingScore,
    weakObjectives,
    feedback: {
      checks,
      message:
        score >= passingScore
          ? 'Station work meets the lab standard. Keep the same sequence discipline at the real station, under your trainer.'
          : 'Review the missed steps and retry. The lab rehearses judgment and sequence — your trainer verifies the hands-on skill in person.',
    },
  };
}
