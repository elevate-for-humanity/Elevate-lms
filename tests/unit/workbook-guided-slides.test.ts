import { describe, expect, it } from 'vitest';
import { workbookSlides } from '../../lib/lms/workbook-slides';
import { GENERIC_STEP_LABELS } from '../../lib/lms/workbook-workspace';
import type { WorkbookSection } from '../../lib/lms/digital-workbooks';
import type { WorkbookTeachingChapter } from '../../lib/lms/workbook-teaching/types';

const section: WorkbookSection = {
  id: 'fixture',
  workbook_id: 'book',
  section_number: 4,
  title: 'Reconciling the books',
  unit: 'Fundamentals',
  pdf_page: 0,
  prompts: ['Explain the source documents.', 'Post the entries.', 'Prove the balances.'],
  lesson_id: null,
};

const chapter: WorkbookTeachingChapter = {
  number: 4,
  heading: 'Reconcile with evidence',
  text: 'Teaching text.',
  example: 'Worked example: the $750 invoice is debited to Accounts Receivable and credited to Service Revenue.',
  review: 'Why do you keep both documents?',
  diagram: ['Gather the documents', 'Post each entry', 'Prove the totals'],
};

const ORIGINAL_TITLES = [
  'Study and notice',
  'Practice 1',
  'Practice 2',
  'Practice 3',
  'Feedback and next goal',
  'Review your work',
];
const ORIGINAL_FIELDS = ['notes', 'practice1', 'practice2', 'practice3', 'nextGoal', undefined];

describe('workbookSlides without a teaching chapter', () => {
  it('keeps the original six slides, in order, with unchanged fields and no steps', () => {
    const slides = workbookSlides(section);
    expect(slides.map((slide) => slide.title)).toEqual(ORIGINAL_TITLES);
    expect(slides.map((slide) => slide.field)).toEqual(ORIGINAL_FIELDS);
    expect(slides.some((slide) => slide.example)).toBe(false);
    for (const slide of slides) expect(slide.steps).toBeUndefined();
  });

  it('keeps the backward-compatible call shapes unchanged', () => {
    expect(workbookSlides(section, 'A caption', 'PARIS').map((slide) => slide.title)).toEqual(ORIGINAL_TITLES);
    expect(workbookSlides(section, undefined, 'PARIS', null).map((slide) => slide.field)).toEqual(ORIGINAL_FIELDS);
  });

  it('gives a Guided: prompt step labels from its own structure, still without an example slide', () => {
    const guidedSection: WorkbookSection = {
      ...section,
      prompts: [
        'Do the worksheet. Guided: record each transaction. Independent: repeat it alone. ' +
          'Expected outcome: the ledgers balance. Reviewer rubric: accuracy first.',
        'Post the entries.',
        'Prove the balances.',
      ],
    };
    const slides = workbookSlides(guidedSection);
    expect(slides).toHaveLength(6);
    expect(slides.some((slide) => slide.example)).toBe(false);
    expect(slides[1].steps).toEqual(['Guided', 'Independent', 'Expected outcome', 'Reviewer rubric']);
    expect(slides[2].steps).toBeUndefined();
    expect(slides.map((slide) => slide.field)).toEqual(ORIGINAL_FIELDS);
  });
});

describe('workbookSlides with a teaching chapter', () => {
  it('inserts a display-only worked-example slide before Practice 1', () => {
    const slides = workbookSlides(section, undefined, 'PARIS', chapter);
    expect(slides).toHaveLength(7);
    expect(slides.map((slide) => slide.title)).toEqual([
      'Study and notice',
      'Worked example',
      'Practice 1',
      'Practice 2',
      'Practice 3',
      'Feedback and next goal',
      'Review your work',
    ]);
    const example = slides[1];
    expect(example.example).toBe(true);
    expect(example.text).toBe(chapter.example);
    // Display-only: no answer field, so no textarea and nothing to save.
    expect(example.field).toBeUndefined();
    expect(example.steps).toBeUndefined();
  });

  it('keeps every answer-bearing slide field exactly as before', () => {
    const slides = workbookSlides(section, undefined, 'PARIS', chapter);
    expect(slides.filter((slide) => slide.field).map((slide) => slide.field)).toEqual([
      'notes',
      'practice1',
      'practice2',
      'practice3',
      'nextGoal',
    ]);
    const review = slides[slides.length - 1];
    expect(review.review).toBe(true);
    expect(review.field).toBeUndefined();
  });

  it('carries the chapter diagram as steps on every practice slide', () => {
    const slides = workbookSlides(section, undefined, 'PARIS', chapter);
    const practices = slides.filter((slide) => slide.field?.startsWith('practice'));
    expect(practices).toHaveLength(3);
    for (const practice of practices) expect(practice.steps).toEqual(chapter.diagram);
    expect(slides[0].steps).toBeUndefined();
  });

  it('uses the generic scaffold for steps when the chapter has no diagram', () => {
    const slides = workbookSlides(section, undefined, 'PARIS', { ...chapter, diagram: [] });
    const practice = slides.find((slide) => slide.field === 'practice1');
    expect(practice?.steps).toEqual(GENERIC_STEP_LABELS);
    expect(slides[1].example).toBe(true);
  });

  it('adds no example slide when the chapter example is blank', () => {
    const slides = workbookSlides(section, undefined, 'PARIS', { ...chapter, example: '  ' });
    expect(slides.map((slide) => slide.title)).toEqual(ORIGINAL_TITLES);
    expect(slides.map((slide) => slide.field)).toEqual(ORIGINAL_FIELDS);
  });
});
