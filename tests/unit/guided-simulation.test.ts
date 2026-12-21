import { describe, expect, it } from 'vitest';
import {
  GUIDED_SIM_PHASE_ORDER,
  buildGuidedFeedback,
  buildGuidedSimulationPlan,
  buildStepDemonstration,
  type GuidedSimStep,
} from '@/lib/lms/guided-simulation';

const steps: GuidedSimStep[] = [
  {
    id: 'step-a',
    title: 'Find the widget',
    prompt: 'Select the widget in the scene.',
    kind: 'identify-part',
    explanation: 'The widget drives the whole assembly.',
    demoTargetId: 'widget',
  },
  {
    id: 'step-b',
    title: 'Report the reading',
    prompt: 'Read the gauge and report the value.',
    kind: 'read-value',
  },
];

describe('guided-simulation framework', () => {
  it('orders demonstrate → guide → feedback for every step, in step order', () => {
    const plan = buildGuidedSimulationPlan({ title: 'Fixture activity', steps });
    expect(plan.map((entry) => entry.phase)).toEqual([
      'demonstrate',
      'guide',
      'feedback',
      'demonstrate',
      'guide',
      'feedback',
    ]);
    expect(plan.map((entry) => entry.stepIndex)).toEqual([0, 0, 0, 1, 1, 1]);
    expect(plan.map((entry) => entry.stepId)).toEqual([
      'step-a',
      'step-a',
      'step-a',
      'step-b',
      'step-b',
      'step-b',
    ]);
    expect(GUIDED_SIM_PHASE_ORDER).toEqual(['demonstrate', 'guide', 'feedback']);
  });

  it('builds the demonstration from the step itself plus fixed mechanics, ending with the hand-off', () => {
    const plan = buildGuidedSimulationPlan({ title: 'Fixture activity', steps });
    const demo = plan[0];
    expect(demo.text).toContain('Watch how this is done first.');
    expect(demo.text).toContain('Find the widget');
    expect(demo.text).toContain('Select the widget in the scene.');
    // identify-part mechanics line (interaction coaching, not an answer)
    expect(demo.text).toContain('select the part in the scene');
    expect(demo.text).toContain('Now it is your turn');
    expect(demo.targetId).toBe('widget');
  });

  it('builds guide narration synced to the current step', () => {
    const plan = buildGuidedSimulationPlan({ title: 'Fixture activity', steps });
    expect(plan[1].text).toContain('Step 1 of 2');
    expect(plan[1].text).toContain('Find the widget');
    expect(plan[4].text).toContain('Step 2 of 2');
    expect(plan[4].text).toContain('Report the reading');
  });

  it('carries the authored explanation on the feedback entry', () => {
    const plan = buildGuidedSimulationPlan({ title: 'Fixture activity', steps });
    expect(plan[2].explanation).toBe('The widget drives the whole assembly.');
    expect(plan[5].explanation).toBe('');
  });

  it('surfaces feedback with its teaching explanation, not just right/wrong', () => {
    const view = buildGuidedFeedback(steps[0], {
      kind: 'success',
      message: 'That is the widget — it drives the assembly.',
    });
    expect(view?.heading).toBe('Correct — here is why');
    expect(view?.message).toContain('That is the widget');
    expect(view?.explanation).toBe('The widget drives the whole assembly.');

    const retry = buildGuidedFeedback(steps[0], { kind: 'retry', message: 'Not the widget.' });
    expect(retry?.heading).toBe('Not yet — here is why');

    const safety = buildGuidedFeedback(steps[0], { kind: 'safety', message: 'Stop.' });
    expect(safety?.heading).toContain('Safety stop');

    expect(buildGuidedFeedback(steps[0], null)).toBeNull();
    expect(buildGuidedFeedback(steps[0], { kind: 'info', message: '  ' })).toBeNull();
  });

  it('prefers authored demonstration text and skips the mechanics line', () => {
    const text = buildStepDemonstration({
      id: 'x',
      title: 'T',
      prompt: 'P',
      kind: 'identify-part',
      demonstration: 'Watch the instructor open the panel first.',
    });
    expect(text).toContain('Watch the instructor open the panel first.');
    expect(text).not.toContain('select the part in the scene');
  });

  it('returns an empty plan for an activity without steps', () => {
    expect(buildGuidedSimulationPlan({ title: 'Empty', steps: [] })).toEqual([]);
    expect(buildStepDemonstration(null)).toBe('');
  });
});
