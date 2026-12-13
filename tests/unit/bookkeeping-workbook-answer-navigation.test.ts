import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { workbookSlides } from '../../lib/lms/workbook-slides';
import { emptyWorkbookAnswers, readWorkbookSelfCheckRecovery, recoverWorkbookSelfCheck, validWorkbookSave } from '../../lib/lms/workbook-validation';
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

  it('puts the self-check form beneath the teaching prompt, separately from Practice 1', () => {
    expect(teaching).toMatch(/Self-check: \{chapter.review\}[\s\S]+\{selfCheck\}/);
    expect(editor).toContain('Save answers and submit self-check');
    expect(editor).toContain('Practice 1 has a separate answer box.');
    expect(editor).toMatch(/if \(await submitSelfCheck\(answer\)\) \{[\s\S]+setSubmittedSelfCheck\(true\);/);
    expect(editor).toContain("{moving ? 'Saving…' : slide.review ? 'Review below' : 'Next'}");
  });

  it('only restores a draft into the editor when it matches the last confirmed answer', () => {
    const raw = JSON.stringify({ text: 'draft answer', basedOn: 'saved answer' });
    expect(recoverWorkbookSelfCheck(raw, 'saved answer')).toEqual({ text: 'draft answer', isCurrent: true });
    expect(recoverWorkbookSelfCheck(raw, 'newer saved answer')).toEqual({ text: 'draft answer', isCurrent: false });
    expect(recoverWorkbookSelfCheck('older raw draft', '')).toEqual({ text: 'older raw draft', isCurrent: false });
    expect(editor).toContain('Use older draft for editing');
    expect(readWorkbookSelfCheckRecovery(JSON.stringify(['older copy', 'older copy', ' ', false])))
      .toEqual(['older copy']);
    expect(readWorkbookSelfCheckRecovery('unusable browser data')).toEqual([]);
    expect(editor).not.toMatch(/if \(await submitSelfCheck\(answer\)\) \{[^}]*setRecoveredSelfChecks/);
  });

  it('accepts older clients and a bounded self-check without losing or substituting practice answers', () => {
    const answers = { ...emptyWorkbookAnswers(), notes: 'notes', practice1: 'practice' };
    const draft = { answers, reviewed: false, expectedVersion: 1 };
    expect(validWorkbookSave(draft)).toBe(true);
    expect(validWorkbookSave({ ...draft, answers: { ...answers, selfCheck: 'self-check' } })).toBe(true);
    expect(validWorkbookSave({ ...draft, answers: { ...answers, selfCheck: ' ' } })).toBe(false);
    expect(validWorkbookSave({ ...draft, answers: { ...answers, selfCheck: 'x'.repeat(1001) } })).toBe(false);
    expect(validWorkbookSave({ ...draft, answers: { ...answers, unexpected: 'no' } })).toBe(false);
  });
});
