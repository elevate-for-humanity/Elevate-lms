import { describe, expect, it } from 'vitest';
import {
  beautyStationResponseCount,
  scoreBeautyStationAttempt,
} from './beauty-station-simulation';
import {
  BARBER_STATION_SIMULATION,
  COSMETOLOGY_STATION_SIMULATION,
  ESTHETICIAN_STATION_SIMULATION,
  NAIL_STATION_SIMULATION,
} from './simulations/beauty-station-configs';
import { BEAUTY_PRACTICE_TARGETS } from './beauty-workbook-practice';

const CONFIGS = [
  BARBER_STATION_SIMULATION,
  COSMETOLOGY_STATION_SIMULATION,
  ESTHETICIAN_STATION_SIMULATION,
  NAIL_STATION_SIMULATION,
];

/** Build the all-correct response array for a config. */
function correctResponses(config: (typeof CONFIGS)[number]): number[] {
  const targets = BEAUTY_PRACTICE_TARGETS[config.variant];
  return config.steps.map((step) => {
    if (step.kind === 'target') {
      return targets.findIndex((target) => target.id === step.targetId);
    }
    return step.correct;
  });
}

describe('beauty station simulations', () => {
  it('ships one config per beauty variant', () => {
    expect(CONFIGS.map((c) => c.variant).sort()).toEqual([
      'barber',
      'cosmetology',
      'esthetics',
      'nail',
    ]);
  });

  it.each(CONFIGS)('$simId: every target step names a real station area', (config) => {
    const ids = new Set(BEAUTY_PRACTICE_TARGETS[config.variant].map((t) => t.id));
    for (const step of config.steps) {
      if (step.kind === 'target') expect(ids.has(step.targetId)).toBe(true);
    }
  });

  it.each(CONFIGS)('$simId: a perfect attempt scores 100 and completes', (config) => {
    const result = scoreBeautyStationAttempt(config, correctResponses(config), 80);
    expect(result).not.toBeNull();
    expect(result?.score).toBe(100);
    expect(result?.completed).toBe(true);
    expect(result?.weakObjectives).toEqual([]);
  });

  it.each(CONFIGS)('$simId: an all-first-option attempt does not complete', (config) => {
    const responses = new Array(beautyStationResponseCount(config)).fill(0);
    const result = scoreBeautyStationAttempt(config, responses, 80);
    expect(result).not.toBeNull();
    expect(result?.completed).toBe(false);
  });

  it.each(CONFIGS)(
    '$simId: every hard-fail option zeroes the attempt',
    (config) => {
      config.steps.forEach((step, index) => {
        if (step.kind !== 'decide' || !step.hardFailOptions) return;
        for (const option of step.hardFailOptions) {
          const responses = correctResponses(config);
          responses[index] = option;
          const result = scoreBeautyStationAttempt(config, responses, 80);
          expect(result?.score).toBe(0);
          expect(result?.completed).toBe(false);
          expect(result?.feedback.hardFail).toBe(step.id);
        }
      });
    },
  );

  it('rejects a truncated response array', () => {
    expect(
      scoreBeautyStationAttempt(BARBER_STATION_SIMULATION, [0, 1], 80),
    ).toBeNull();
  });
});
