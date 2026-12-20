import { describe, expect, it } from 'vitest';
import {
  defaultStepLabels,
  GENERIC_STEP_LABELS,
  joinWorkSteps,
  splitWorkSteps,
  WORK_STEP_HEADER,
} from '../../lib/lms/workbook-workspace';

const LABELS = ['Identify the documents', 'Record the entry', 'Check the balance'];

describe('WORK_STEP_HEADER', () => {
  it('formats the header line exactly', () => {
    expect(WORK_STEP_HEADER(1, 'Identify the documents')).toBe('Step 1: Identify the documents');
    expect(WORK_STEP_HEADER(3, 'Check the balance')).toBe('Step 3: Check the balance');
  });
});

describe('joinWorkSteps / splitWorkSteps round-trip', () => {
  it('serializes per-step entries under their headers, joined by blank lines', () => {
    const text = joinWorkSteps(['', 'Invoice and receipt', 'Debit AR, credit revenue', 'Totals match'], LABELS);
    expect(text).toBe(
      'Step 1: Identify the documents\nInvoice and receipt\n\n' +
        'Step 2: Record the entry\nDebit AR, credit revenue\n\n' +
        'Step 3: Check the balance\nTotals match',
    );
    expect(splitWorkSteps(text, LABELS)).toEqual({
      mode: 'steps',
      entries: ['', 'Invoice and receipt', 'Debit AR, credit revenue', 'Totals match'],
    });
  });

  it('is lossless in both directions for canonical steps-mode text', () => {
    const entries = ['', 'first\nwith two lines', '', 'last step'];
    const text = joinWorkSteps(entries, LABELS);
    const split = splitWorkSteps(text, LABELS);
    expect(split).toEqual({ mode: 'steps', entries });
    if (split.mode === 'steps') expect(joinWorkSteps(split.entries, LABELS)).toBe(text);
  });

  it('accepts a bare per-step array (no leading entry)', () => {
    const text = joinWorkSteps(['a', 'b', 'c'], LABELS);
    expect(splitWorkSteps(text, LABELS)).toEqual({ mode: 'steps', entries: ['', 'a', 'b', 'c'] });
  });

  it('keeps a leading entry before the first header, losslessly', () => {
    const entries = ['Notes I wrote before the steps existed', 'one', 'two', 'three'];
    const text = joinWorkSteps(entries, LABELS);
    expect(text.startsWith('Notes I wrote before the steps existed\n\nStep 1: Identify the documents')).toBe(true);
    const split = splitWorkSteps(text, LABELS);
    expect(split).toEqual({ mode: 'steps', entries });
    if (split.mode === 'steps') expect(joinWorkSteps(split.entries, LABELS)).toBe(text);
  });

  it('preserves trailing blank steps as bare headers', () => {
    const text = joinWorkSteps(['', 'only step one', '', ''], LABELS);
    expect(text).toBe(
      'Step 1: Identify the documents\nonly step one\n\nStep 2: Record the entry\n\nStep 3: Check the balance',
    );
    expect(splitWorkSteps(text, LABELS)).toEqual({
      mode: 'steps',
      entries: ['', 'only step one', '', ''],
    });
  });
});

describe('empty handling', () => {
  it('produces an empty string when every entry is blank, so an untouched workspace saves nothing new', () => {
    expect(joinWorkSteps(['', '', '', ''], LABELS)).toBe('');
    expect(joinWorkSteps(['', ' ', '\n', ''], LABELS)).toBe('');
    expect(joinWorkSteps([], LABELS)).toBe('');
  });

  it('treats an empty saved answer as legacy (the editor supplies blank step entries itself)', () => {
    expect(splitWorkSteps('', LABELS)).toEqual({ mode: 'legacy' });
  });
});

describe('legacy detection — existing student text is never reinterpreted', () => {
  it('returns legacy for plain prose answers', () => {
    expect(splitWorkSteps('I explained a detailed learning goal.', LABELS)).toEqual({ mode: 'legacy' });
    expect(splitWorkSteps('Step by step I checked everything twice.', LABELS)).toEqual({ mode: 'legacy' });
  });

  it('returns legacy when only some headers are present', () => {
    const partial = 'Step 1: Identify the documents\nI found them.\n\nSome more writing.';
    expect(splitWorkSteps(partial, LABELS)).toEqual({ mode: 'legacy' });
  });

  it('returns legacy when headers appear out of order', () => {
    const outOfOrder =
      'Step 2: Record the entry\nx\n\nStep 1: Identify the documents\ny\n\nStep 3: Check the balance\nz';
    expect(splitWorkSteps(outOfOrder, LABELS)).toEqual({ mode: 'legacy' });
  });

  it('returns legacy when a header is only part of a longer line', () => {
    const inline =
      'My Step 1: Identify the documents plan\n\nStep 2: Record the entry\nx\n\nStep 3: Check the balance\ny';
    expect(splitWorkSteps(inline, LABELS)).toEqual({ mode: 'legacy' });
  });

  it('returns legacy for a different label set', () => {
    const text = joinWorkSteps(['', 'a', 'b', 'c'], LABELS);
    expect(splitWorkSteps(text, ['Other', 'Labels', 'Here'])).toEqual({ mode: 'legacy' });
  });
});

describe('header-like text inside an entry', () => {
  it('does not corrupt the entry-level round-trip (join escapes it, split unescapes it)', () => {
    const entries = [
      '',
      'First I wrote this line:\nStep 2: Record the entry\nbecause the prompt quoted it',
      'real step two',
      'Step 1: Identify the documents',
    ];
    const text = joinWorkSteps(entries, LABELS);
    // The stored form escapes the quoted header lines with one backslash.
    expect(text).toContain('\\Step 2: Record the entry');
    expect(text).toContain('\\Step 1: Identify the documents');
    const split = splitWorkSteps(text, LABELS);
    expect(split).toEqual({ mode: 'steps', entries });
    if (split.mode === 'steps') expect(joinWorkSteps(split.entries, LABELS)).toBe(text);
  });

  it('round-trips an entry line that already starts with a backslash before a header-like line', () => {
    const entries = ['', '\\Step 2: Record the entry', 'b', 'c'];
    const text = joinWorkSteps(entries, LABELS);
    expect(splitWorkSteps(text, LABELS)).toEqual({ mode: 'steps', entries });
  });

  it('normalizes hand-written steps text once, then round-trips exactly', () => {
    // Not produced by joinWorkSteps (no escaping): the quoted header line
    // inside step 1's entry is parsed as the step 2 boundary, and the real
    // step 2 header line lands inside step 2's entry. The first
    // re-serialization escapes that line (documented normalization — the
    // string gains a backslash but loses no content), and from then on
    // the round-trip is exact and stable.
    const text =
      'Step 1: Identify the documents\nStep 2: Record the entry\nquoted\n\nStep 2: Record the entry\nreal\n\nStep 3: Check the balance\ndone';
    const split = splitWorkSteps(text, LABELS);
    expect(split.mode).toBe('steps');
    if (split.mode !== 'steps') return;
    const reserialized = joinWorkSteps(split.entries, LABELS);
    expect(reserialized).toContain('\\Step 2: Record the entry\nreal');
    expect(splitWorkSteps(reserialized, LABELS)).toEqual(split);
    const splitAgain = splitWorkSteps(reserialized, LABELS);
    if (splitAgain.mode === 'steps') {
      expect(joinWorkSteps(splitAgain.entries, LABELS)).toBe(reserialized);
    }
  });
});

describe('defaultStepLabels', () => {
  const section = {
    prompts: ['First prompt.', 'Second prompt.', 'Third prompt.'],
  };

  it('prefers the teaching chapter diagram, in order', () => {
    const labels = defaultStepLabels(section, 'practice2', {
      diagram: ['Start: basics', 'Assets + sales', 'Reconcile + statements'],
    });
    expect(labels).toEqual(['Start: basics', 'Assets + sales', 'Reconcile + statements']);
  });

  it('ignores blank diagram entries and falls through when the diagram is empty', () => {
    expect(defaultStepLabels(section, 'practice1', { diagram: [] })).toEqual(GENERIC_STEP_LABELS);
    expect(defaultStepLabels(section, 'practice1', { diagram: ['  ', 'Only step'] })).toEqual(['Only step']);
  });

  it('derives labels from the prompt Guided: structure, split like PromptText', () => {
    const guided = {
      prompts: [
        'Do the worksheet. Guided: record each transaction. Independent: repeat for a second business. ' +
          'Expected outcome: both ledgers balance. Reviewer rubric: accuracy first.',
        'p2',
        'p3',
      ],
    };
    expect(defaultStepLabels(guided, 'practice1', null)).toEqual([
      'Guided',
      'Independent',
      'Expected outcome',
      'Reviewer rubric',
    ]);
    // A different practice field reads its own prompt.
    expect(defaultStepLabels(guided, 'practice2', null)).toEqual(GENERIC_STEP_LABELS);
  });

  it('falls back to the generic 3-step scaffold — no invented subject content', () => {
    expect(defaultStepLabels(section, 'practice1', null)).toEqual([
      'Work the problem step by step',
      'Show each step of your work',
      'Check your result and explain it',
    ]);
    expect(defaultStepLabels(section, 'notes', null)).toEqual(GENERIC_STEP_LABELS);
    expect(defaultStepLabels(section, 'practice3')).toEqual(GENERIC_STEP_LABELS);
  });

  it('a single Guided: marker alone is prose, not a step structure', () => {
    const prose = { prompts: ['Guided: just do it carefully.', 'p2', 'p3'] };
    expect(defaultStepLabels(prose, 'practice1', null)).toEqual(GENERIC_STEP_LABELS);
  });
});
