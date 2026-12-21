/**
 * Phase 2 — AITeachingPlayer teaching deck.
 *
 * The player must present the Phase 1 assembler's teaching sequence
 * (explain → worked example → guided walkthrough → knowledge check → recap)
 * with the assembler's teaching dialogue as narration, and must fall back to
 * the existing body-split slides — inventing nothing — when a lesson's
 * authored parts cannot yield a worked example or a walkthrough.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import AITeachingPlayer from '@/components/lms/AITeachingPlayer';
import {
  buildTeachingDeckSlides,
  teachingDeckOrFallback,
  teachingDeckSlidesFromParts,
} from '@/lib/lms/teaching-deck';
import {
  buildTeachingScript,
  teachingScriptPartsFromExperience,
  type TeachingScriptParts,
} from '@/lib/video/teaching-script';

vi.mock('next/image', () => ({
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));

vi.mock('@/components/voice/useNaturalVoice', () => ({
  useNaturalVoice: () => ({
    play: vi.fn(async () => undefined),
    stop: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(async () => undefined),
    isPlaying: false,
    isLoading: false,
    isPaused: false,
    error: null,
  }),
}));

const parts: TeachingScriptParts = {
  title: 'Mixing Disinfectant Safely',
  objectives: ['Mix disinfectant at the correct ratio'],
  explanationSections: [
    { heading: 'Why ratio matters', body: 'A weak solution does not disinfect tools.' },
  ],
  workedExample:
    'For example, mixing 2 ounces of concentrate into 32 ounces of water gives us a total of 34 ounces of solution.',
  guidedSteps: ['Measure the concentrate.', 'Add the water.', 'Label the bottle.'],
  knowledgeChecks: [{ question: 'What ratio does the label require for this disinfectant?' }],
  keyTakeaways: ['Always follow the label ratio.'],
};

const experience = {
  readingGuide: {
    sections: [{ heading: 'Why ratio matters', body: 'A weak solution does not disinfect tools.' }],
    keyTakeaways: ['Always follow the label ratio.'],
  },
  exercises: [
    {
      workedExample:
        'For example, mixing 2 ounces of concentrate into 32 ounces of water gives us a total of 34 ounces of solution.',
      instructions: ['Measure the concentrate.', 'Add the water.'],
    },
  ],
  practicalTask: { steps: ['Label the bottle.'] },
  knowledgeChecks: [{ question: 'What ratio does the label require for this disinfectant?' }],
};

describe('teaching deck from authored parts', () => {
  it('produces explain, worked-example, walkthrough, check, and recap slides in order', () => {
    const deck = teachingDeckSlidesFromParts(parts);
    expect(deck).not.toBeNull();
    const kinds = deck!.map((slide) => slide.kind);
    const teachingKinds = ['explanation', 'worked-example', 'guided-walkthrough', 'knowledge-check', 'recap'];
    const positions = teachingKinds.map((kind) => kinds.indexOf(kind as never));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('narrates the assembler teaching dialogue, not verbatim body text', () => {
    const deck = teachingDeckSlidesFromParts(parts)!;
    const narration = deck.map((slide) => slide.narration).join(' ');
    // The deck's spoken text is exactly the Phase 1 assembler's script.
    expect(narration).toBe(buildTeachingScript(parts));
    // Teaching connectives the raw body never contained.
    expect(narration).toContain("Now let's work through an example together.");
    expect(narration).toContain('Now you try step one on your own');
    // The worked-example slide works the lesson's own example, framed as teaching.
    const worked = deck.find((slide) => slide.kind === 'worked-example')!;
    expect(worked.narration).toContain('mixing 2 ounces of concentrate');
    expect(worked.narration).not.toBe(parts.workedExample);
    // The walkthrough slide is a step-by-step activity, not a body paragraph.
    const walkthrough = deck.find((slide) => slide.kind === 'guided-walkthrough')!;
    expect(walkthrough.narration).toContain('Step 1: Measure the concentrate.');
    expect(walkthrough.narration).toContain('Step 3: Label the bottle.');
    // The check slide poses the lesson's own question.
    const check = deck.find((slide) => slide.kind === 'knowledge-check')!;
    expect(check.narration).toContain('What ratio does the label require');
  });

  it('builds the same deck from a lesson experience object', () => {
    const deck = buildTeachingDeckSlides({
      experience,
      title: 'Mixing Disinfectant Safely',
      objectives: ['Mix disinfectant at the correct ratio'],
    });
    expect(deck).not.toBeNull();
    expect(deck!.map((slide) => slide.kind)).toEqual(
      teachingDeckSlidesFromParts(
        teachingScriptPartsFromExperience(experience, {
          title: 'Mixing Disinfectant Safely',
          learningObjectives: ['Mix disinfectant at the correct ratio'],
        }),
      )!.map((slide) => slide.kind),
    );
    expect(deck!.find((slide) => slide.kind === 'guided-walkthrough')!.narration).toContain(
      'Step 3: Label the bottle.',
    );
  });
});

describe('fallback for sparse lessons', () => {
  const fallbackSlides = [
    { title: 'Sparse Lesson', narration: 'Opening body text.' },
    { title: 'Only Section', narration: 'Section body text.' },
  ];

  it('returns null deck when there is no worked example or no walkthrough', () => {
    expect(teachingDeckSlidesFromParts({ title: 'Sparse', explanationSections: [{ heading: 'H', body: 'B.' }] })).toBeNull();
    expect(
      teachingDeckSlidesFromParts({ title: 'Sparse', workedExample: 'An example.', guidedSteps: [] }),
    ).toBeNull();
    expect(
      teachingDeckSlidesFromParts({ title: 'Sparse', guidedSteps: ['Do the step.'] }),
    ).toBeNull();
    expect(
      buildTeachingDeckSlides({
        experience: { readingGuide: { sections: [{ heading: 'H', body: 'B.' }] } },
        title: 'Sparse',
      }),
    ).toBeNull();
  });

  it('keeps the old body-split slides unchanged, tagged as body slides', () => {
    const slides = teachingDeckOrFallback(
      { experience: { readingGuide: { sections: [{ heading: 'H', body: 'B.' }] } }, title: 'Sparse Lesson' },
      fallbackSlides,
    );
    expect(slides).toEqual(fallbackSlides.map((slide) => ({ ...slide, kind: 'body' })));
  });
});

describe('AITeachingPlayer with a teaching deck', () => {
  it('renders the teaching slide kind and its dialogue, with the existing controls', () => {
    const deck = teachingDeckSlidesFromParts(parts)!;
    render(
      <AITeachingPlayer
        courseTitle="Cosmetology"
        lessonTitle={parts.title}
        instructorName="Instructor"
        instructorImage="/instructor.png"
        slides={deck}
      />,
    );
    expect(screen.getByText('Introduction')).toBeTruthy();
    expect(screen.getByText(/Today's lesson is Mixing Disinfectant Safely/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Play lesson/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next slide' })).toBeTruthy();
    expect(screen.getByText(`Slide 1 of ${deck.length}`)).toBeTruthy();
  });
});
