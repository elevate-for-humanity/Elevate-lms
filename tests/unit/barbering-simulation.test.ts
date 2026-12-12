import { describe, expect, it } from 'vitest';
import {
  SCENARIO_SIMULATOR_KEY,
  scenarioResponseCount,
  scoreScenarioAttempt,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';
import {
  BARBERING_CLIENT_LAB_SIM_ID,
  BARBERING_CLIENT_LAB_SIMULATION,
} from '@/lib/lms/simulations/barbering-simulation';
import { getSimulation } from '@/lib/simulations/registry';
import { getScenarioSimulation } from '@/lib/lms/simulations/index';

const PASS = 80;

/** Build the all-correct response vector for a config from its own data. */
function correctResponses(config: ScenarioSimulationConfig): number[] {
  const responses: number[] = [];
  for (const step of config.steps) {
    if (step.kind === 'inspect') {
      step.items.forEach((item) => responses.push(item.defect ? 1 : 0));
    } else if (step.kind === 'decide') {
      responses.push(step.correct);
    } else {
      responses.push(Math.round(step.answer * (step.responseScale ?? 1)));
    }
  }
  return responses;
}

describe('barbering client lab — attachment contract', () => {
  it('is the registered scenario simulation the course player resolves', () => {
    expect(BARBERING_CLIENT_LAB_SIMULATION.simulator).toBe(SCENARIO_SIMULATOR_KEY);
    expect(BARBERING_CLIENT_LAB_SIMULATION.simId).toBe(BARBERING_CLIENT_LAB_SIM_ID);
    expect(getScenarioSimulation(BARBERING_CLIENT_LAB_SIM_ID)).toBe(
      BARBERING_CLIENT_LAB_SIMULATION,
    );
    const module = getSimulation(BARBERING_CLIENT_LAB_SIM_ID);
    expect(module?.component).toBe('ScenarioSimulator');
    expect(module?.trade).toBe('barbering');
  });

  it('fits the learner interactions API response budget', () => {
    // 7 inspection judgments + 4 decisions + 1 calculation.
    expect(scenarioResponseCount(BARBERING_CLIENT_LAB_SIMULATION)).toBe(12);
  });
});

describe('barbering client lab — scoring', () => {
  it('scores a perfect attempt at 100 and completed', () => {
    const result = scoreScenarioAttempt(
      BARBERING_CLIENT_LAB_SIMULATION,
      correctResponses(BARBERING_CLIENT_LAB_SIMULATION),
      PASS,
    );
    expect(result).not.toBeNull();
    expect(result!.score).toBe(100);
    expect(result!.completed).toBe(true);
    expect(result!.weakObjectives).toEqual([]);
    expect(result!.feedback.hardFail).toBeNull();
  });

  it('hard-fails proceeding over broken skin or a suspected contagious condition', () => {
    for (const bad of [1, 2]) {
      const responses = correctResponses(BARBERING_CLIENT_LAB_SIMULATION);
      // Layout: 7 inspection ints, then the consultation decision — the
      // scalp-finding decision is response index 8.
      responses[8] = bad;
      const result = scoreScenarioAttempt(BARBERING_CLIENT_LAB_SIMULATION, responses, PASS);
      expect(result!.score).toBe(0);
      expect(result!.completed).toBe(false);
      expect(result!.feedback.hardFail).toBe('scalp-finding');
      expect(String(result!.feedback.message)).toMatch(/never diagnoses/);
    }
  });

  it('scores the price confirmation from the agreed services ($35 + $15 + $10 = $60)', () => {
    const responses = correctResponses(BARBERING_CLIENT_LAB_SIMULATION);
    // The calculation is response index 10 (7 inspection + 3 decisions).
    responses[10] = 50;
    const result = scoreScenarioAttempt(BARBERING_CLIENT_LAB_SIMULATION, responses, PASS);
    const calc = (result!.feedback.checks as Array<any>).find(
      (check) => check.key === 'price-confirmation',
    );
    expect(calc.points).toBe(0);
    expect(result!.score).toBeLessThan(100);
    expect(result!.weakObjectives).toContain('Price confirmation');
  });

  it('flags a reused disposable blade judged serviceable as a tool-processing miss', () => {
    const responses = correctResponses(BARBERING_CLIENT_LAB_SIMULATION);
    // First inspection item is the immersed used blade — a defect.
    responses[0] = 0;
    const result = scoreScenarioAttempt(BARBERING_CLIENT_LAB_SIMULATION, responses, PASS);
    const check = (result!.feedback.checks as Array<any>).find(
      (entry) => entry.key === 'tool-processing-blade-reuse',
    );
    expect(check.passed).toBe(false);
    expect(result!.weakObjectives).toContain('Tool cleaning and disinfection');
  });
});
