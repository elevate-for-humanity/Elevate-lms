import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { workbookSlides } from '../../lib/lms/workbook-slides';
import type { WorkbookSection } from '../../lib/lms/digital-workbooks';

const editor = readFileSync('components/lms/DigitalWorkbook.tsx', 'utf8');
const teaching = readFileSync('components/lms/WorkbookTeaching.tsx', 'utf8');

const section: WorkbookSection = {
  id: 'fixture',
  workbook_id: 'book',
  section_number: 1,
  title: 'Financial statements',
  unit: 'Fundamentals',
  pdf_page: 0,
  prompts: ['Explain what belongs on an income statement.'],
  lesson_id: null,
};

describe('bookkeeping workbook answer navigation', () => {
  it('keeps study notes distinct from the authored first practice answer', () => {
    const [notes, practice] = workbookSlides(section);
    expect(notes.field).toBe('notes');
    expect(practice.field).toBe('practice1');
    expect(practice.title).toBe('Practice 1');
    expect(practice.text).toBe(section.prompts[0]);
  });

  it('opens the existing practice screen through save-first navigation, without a parallel form', () => {
    expect(editor).toContain("bookkeeping && slide.field === 'notes' && slides[1]?.field === 'practice1'");
    expect(editor).toContain('Open Practice 1 answer box');
    expect(editor).toContain('void move(1, true)');
    expect(editor).toMatch(/if \(!\(await save\(\)\)\) return;\s+focusAfterMove\.current = focusHeading;\s+setStep\(next\)/);
    expect(editor).toContain('screenHeading.current?.focus()');
    expect(editor).toContain('value={draft.answers[slide.field]}');
  });

  it('tells the learner that the teaching self-check is not a submitted response', () => {
    expect(teaching).toContain('This self-check is not submitted.');
    expect(teaching).toContain('Open Practice 1 answer box');
    expect(teaching).toContain('<strong>Next</strong> below');
  });
});
