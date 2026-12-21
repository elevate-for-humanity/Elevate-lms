import { describe, expect, it } from 'vitest';
import {
  buildDemonstrationNarration,
  buildStepNarration,
} from '@/lib/lms/guided-narration';

const TITLE = 'Virtual gauge practice';

const STEPS = [
  { title: 'Open the panel', prompt: 'Use the latch on the left side' },
  { title: 'Check the gauge', prompt: 'Read the dial and note the value' },
  { title: 'Close the panel', prompt: 'Press the latch until it clicks' },
];

/** Fixed generic connectives the helper is allowed to add. */
const GENERIC = [
  "I'm PARIS.",
  `Let's work through ${TITLE} together.`,
  "Let's work through this together.",
  'Take your time with this step — the next step builds on it.',
  'Take your time with this step.',
  'Watch how this is done.',
  'Now it is your turn.',
];

/**
 * No-invention check: after removing every input string and every known
 * generic connective, only step numbering, punctuation, and whitespace
 * may remain.
 */
function expectNoInventedContent(output: string, inputs: string[]) {
  let remainder = output;
  for (const text of [...inputs, ...GENERIC]) {
    remainder = remainder.split(text).join(' ');
  }
  remainder = remainder.replace(/Step/g, ' ').replace(/\bof\b/g, ' ');
  expect(remainder).toMatch(/^[\d\s.:—-]*$/);
}

describe('buildStepNarration', () => {
  it('narrates only the current step, with its step numbering', () => {
    const text = buildStepNarration({ title: TITLE, steps: STEPS, currentIndex: 1 });
    expect(text).toContain('Step 2 of 3');
    expect(text).toContain('Check the gauge');
    expect(text).toContain('Read the dial and note the value');
    // No other step's text leaks into the current step's narration.
    expect(text).not.toContain('Open the panel');
    expect(text).not.toContain('Use the latch on the left side');
    expect(text).not.toContain('Close the panel');
    expect(text).not.toContain('Press the latch until it clicks');
  });

  it('opens step 0 with a lead-in naming the guide and the activity title', () => {
    const text = buildStepNarration({ title: TITLE, steps: STEPS, currentIndex: 0 });
    expect(text.startsWith("I'm PARIS.")).toBe(true);
    expect(text).toContain(`Let's work through ${TITLE} together.`);
    expect(text).toContain('Step 1 of 3');
    expect(text).toContain('Open the panel');
  });

  it('uses the supplied guide name in the lead-in', () => {
    const text = buildStepNarration({
      title: TITLE,
      steps: STEPS,
      currentIndex: 0,
      guideName: 'Marcus',
    });
    expect(text.startsWith("I'm Marcus.")).toBe(true);
    expect(text).not.toContain('PARIS');
  });

  it('does not repeat the lead-in on later steps', () => {
    const text = buildStepNarration({ title: TITLE, steps: STEPS, currentIndex: 2 });
    expect(text).not.toContain("I'm PARIS");
    expect(text).not.toContain(TITLE);
    expect(text).toContain('Step 3 of 3');
  });

  it('closes non-final steps with the generic connective and final steps without it', () => {
    const middle = buildStepNarration({ title: TITLE, steps: STEPS, currentIndex: 1 });
    expect(middle.endsWith('Take your time with this step — the next step builds on it.')).toBe(
      true,
    );
    const final = buildStepNarration({ title: TITLE, steps: STEPS, currentIndex: 2 });
    expect(final).not.toContain('next step builds on it');
    expect(final.endsWith('Take your time with this step.')).toBe(true);
  });

  it('falls back to instruction when a step has no prompt, and includes both when they differ', () => {
    const instructionOnly = buildStepNarration({
      title: TITLE,
      steps: [{ title: 'Measure', instruction: 'Record the reading in millimetres' }],
      currentIndex: 0,
    });
    expect(instructionOnly).toContain('Record the reading in millimetres');
    const both = buildStepNarration({
      title: TITLE,
      steps: [{ prompt: 'Do the check', instruction: 'Then write down what you saw' }],
      currentIndex: 0,
    });
    expect(both).toContain('Do the check');
    expect(both).toContain('Then write down what you saw');
  });

  it('returns an empty string for empty steps or an out-of-range index', () => {
    expect(buildStepNarration({ title: TITLE, steps: [], currentIndex: 0 })).toBe('');
    expect(buildStepNarration({ title: TITLE, steps: STEPS, currentIndex: 3 })).toBe('');
    expect(buildStepNarration({ title: TITLE, steps: STEPS, currentIndex: -1 })).toBe('');
  });

  it('invents no subject content: every sentence comes from the inputs or the generic connectives', () => {
    for (const currentIndex of [0, 1, 2]) {
      const text = buildStepNarration({ title: TITLE, steps: STEPS, currentIndex });
      const step = STEPS[currentIndex];
      expectNoInventedContent(text, [step.title, step.prompt]);
    }
  });
});

describe('buildDemonstrationNarration', () => {
  it('walks through all steps in order and ends with the hand-off', () => {
    const text = buildDemonstrationNarration({ title: TITLE, steps: STEPS });
    expect(text.startsWith('Watch how this is done.')).toBe(true);
    expect(text.endsWith('Now it is your turn.')).toBe(true);
    expect(text).toContain(TITLE);
    const positions = STEPS.map((step) => text.indexOf(step.prompt));
    for (const position of positions) expect(position).toBeGreaterThan(-1);
    expect(positions[0]).toBeLessThan(positions[1]);
    expect(positions[1]).toBeLessThan(positions[2]);
    expect(text).toContain('Step 1:');
    expect(text).toContain('Step 2:');
    expect(text).toContain('Step 3:');
    for (const step of STEPS) {
      expect(text).toContain(step.title);
      expect(text).toContain(step.prompt);
    }
  });

  it('returns an empty string when there are no steps', () => {
    expect(buildDemonstrationNarration({ title: TITLE, steps: [] })).toBe('');
  });

  it('invents no subject content: every sentence comes from the inputs or the generic connectives', () => {
    const text = buildDemonstrationNarration({ title: TITLE, steps: STEPS });
    expectNoInventedContent(
      text,
      [TITLE, ...STEPS.flatMap((step) => [step.title, step.prompt])],
    );
  });
});
