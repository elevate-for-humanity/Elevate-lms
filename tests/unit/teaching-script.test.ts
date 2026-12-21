import { describe, expect, it } from 'vitest';

import {
  buildTeachingScript,
  hasTeachingScriptParts,
  teachingScriptPartsFromExperience,
  type TeachingScriptParts,
} from '@/lib/video/teaching-script';

const parts: TeachingScriptParts = {
  title: 'Mixing Disinfectant Safely',
  objectives: ['Mix disinfectant at the correct ratio'],
  explanationSections: [
    { heading: 'Why ratio matters', body: 'A weak solution does not disinfect tools.' },
    { heading: 'Reading the label', body: 'The label states the ratio for salon use.' },
  ],
  workedExample:
    'For example, mixing 2 ounces of concentrate into 32 ounces of water gives us a total of 34 ounces of solution.',
  guidedSteps: ['Measure the concentrate.', 'Add the water.', 'Label the bottle.'],
  knowledgeChecks: [{ question: 'What ratio does the label require for this disinfectant?' }],
  keyTakeaways: ['Always follow the label ratio.'],
};

// The only text the assembler may add is short connective teaching language.
const CONNECTIVES = [
  "Today's lesson is Mixing Disinfectant Safely.",
  'By the end of this lesson, you will be able to do the following.',
  "Now let's work through an example together.",
  "Now let's practice together, step by step.",
  'Follow along with me.',
  'Now you try step one on your own, then work through the remaining steps.',
  "Let's check your understanding.",
  "Let's recap the key points.",
];

function sourceSentences(p: TeachingScriptParts): string[] {
  return [
    ...(p.objectives ?? []),
    ...(p.explanationSections ?? []).flatMap((section) => [section.heading, section.body]),
    ...(p.workedExample ? [p.workedExample] : []),
    ...(p.guidedSteps ?? []).map((step, index) => `Step ${index + 1}: ${step}`),
    ...(p.knowledgeChecks ?? []).map((check) => check.question),
    ...(p.keyTakeaways ?? []),
  ].map((sentence) => (sentence.endsWith('.') || sentence.endsWith('?') ? sentence : `${sentence}.`));
}

describe('buildTeachingScript', () => {
  it('orders intro/objectives, explanation, worked example, guided walkthrough, check, and recap', () => {
    const script = buildTeachingScript(parts);
    const positions = [
      "Today's lesson is Mixing Disinfectant Safely.",
      'Mix disinfectant at the correct ratio.',
      'Why ratio matters.',
      'The label states the ratio for salon use.',
      'For example, mixing 2 ounces',
      'Step 1: Measure the concentrate.',
      'Step 3: Label the bottle.',
      'What ratio does the label require',
      'Always follow the label ratio.',
    ].map((needle) => script.indexOf(needle));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('walks the guided steps in order and hands off to the learner', () => {
    const script = buildTeachingScript(parts);
    expect(script.indexOf('Step 1:')).toBeLessThan(script.indexOf('Step 2:'));
    expect(script.indexOf('Step 2:')).toBeLessThan(script.indexOf('Step 3:'));
    expect(script).toContain('Now you try step one');
  });

  it('invents no subject content: every sentence is a source sentence or a connective', () => {
    const script = buildTeachingScript(parts);
    const allowed = new Set([...CONNECTIVES, ...sourceSentences(parts)]);
    const sentences = script.match(/[^.!?]+[.!?]+/g)?.map((sentence) => sentence.trim()) ?? [];
    expect(sentences.length).toBeGreaterThan(0);
    for (const sentence of sentences) {
      expect(allowed.has(sentence), `invented sentence: ${sentence}`).toBe(true);
    }
    // And every source part is present in the output.
    for (const sentence of sourceSentences(parts)) {
      expect(script).toContain(sentence.replace(/\.$/, ''));
    }
  });

  it('returns an empty script for empty parts and a minimal script for a title only', () => {
    expect(buildTeachingScript({ title: '' })).toBe('');
    expect(buildTeachingScript({ title: '  ' })).toBe('');
    expect(buildTeachingScript({ title: 'Solo Title' })).toBe("Today's lesson is Solo Title.");
    expect(hasTeachingScriptParts({ title: 'Solo Title' })).toBe(false);
    expect(hasTeachingScriptParts(parts)).toBe(true);
  });
});

describe('teachingScriptPartsFromExperience', () => {
  it('extracts parts from the content_json.experience shape', () => {
    const experience = {
      readingGuide: {
        sections: [{ heading: 'Why ratio matters', body: 'A weak solution does not disinfect tools.' }],
        keyTakeaways: ['Always follow the label ratio.'],
      },
      exercises: [
        {
          workedExample: 'For example, mixing 2 ounces of concentrate gives us the right solution.',
          instructions: ['Measure the concentrate.', 'Add the water.'],
        },
      ],
      practicalTask: { instructions: ['Label the bottle.'], steps: ['Record the mix date.'] },
      knowledgeChecks: [
        { question: 'What ratio does the label require?' },
        { prompt: 'Which bottle is labeled correctly?' },
        { question: '' },
      ],
    };
    const extracted = teachingScriptPartsFromExperience(
      { experience },
      { title: 'Mixing Disinfectant Safely', learning_objectives: ['Mix disinfectant at the correct ratio'] },
    );
    expect(extracted.title).toBe('Mixing Disinfectant Safely');
    expect(extracted.objectives).toEqual(['Mix disinfectant at the correct ratio']);
    expect(extracted.explanationSections).toEqual([
      { heading: 'Why ratio matters', body: 'A weak solution does not disinfect tools.' },
    ]);
    expect(extracted.workedExample).toContain('2 ounces');
    expect(extracted.guidedSteps).toEqual([
      'Measure the concentrate.',
      'Add the water.',
      'Label the bottle.',
      'Record the mix date.',
    ]);
    expect(extracted.knowledgeChecks).toEqual([
      { question: 'What ratio does the label require?' },
      { question: 'Which bottle is labeled correctly?' },
    ]);
    expect(extracted.keyTakeaways).toEqual(['Always follow the label ratio.']);

    const script = buildTeachingScript(extracted);
    expect(script.indexOf('Why ratio matters.')).toBeLessThan(script.indexOf('For example, mixing 2 ounces'));
    expect(script.indexOf('Step 1: Measure the concentrate.')).toBeLessThan(
      script.indexOf('What ratio does the label require?'),
    );
  });

  it('accepts the experience object directly and tolerates missing fields', () => {
    const extracted = teachingScriptPartsFromExperience(
      { readingGuide: { sections: [], keyTakeaways: [] } },
      'Plain Title',
    );
    expect(extracted).toEqual({ title: 'Plain Title' });
    expect(buildTeachingScript(extracted)).toBe("Today's lesson is Plain Title.");
    expect(teachingScriptPartsFromExperience(null, null)).toEqual({ title: '' });
    expect(buildTeachingScript(teachingScriptPartsFromExperience(undefined, undefined))).toBe('');
  });
});
