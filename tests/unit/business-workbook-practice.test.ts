import { describe, expect, it } from 'vitest';
import {
  BOOKKEEPING_TRANSFER_CASES,
  businessWorkbookPractice,
  checkBusinessWorkbookPractice,
  validPracticeUnits,
} from '@/lib/lms/business-workbook-practice';

describe('source-aligned bookkeeping transfer cases', () => {
  it('maps only authored bookkeeping chapters and their main-course copies', () => {
    for (const item of BOOKKEEPING_TRANSFER_CASES) {
      expect(businessWorkbookPractice('intuit-bookkeeping-guided-practice', item.section)).toBe(
        item,
      );
      expect(
        businessWorkbookPractice('intuit-bookkeeping-guided-practice', item.section + 100),
      ).toBe(item);
    }
    for (const section of [1, 2, 4, 5, 8, 9, 11, 12, 13, 14, 17, 18, 203])
      expect(businessWorkbookPractice('intuit-bookkeeping-guided-practice', section)).toBeNull();
    expect(businessWorkbookPractice('business-esb-retail-projects', 3)).toBeNull();
  });
  it.each([
    [3, [700, 300]],
    [6, [550, 0]],
    [7, [180, 60, 90]],
    [10, [200, 600, 0]],
    [15, [1625, 1625, 0]],
    [16, [1000, 300, 700]],
  ])('reconciles section %i to its supplied source documents', (section, expected) => {
    const task = businessWorkbookPractice('intuit-bookkeeping-guided-practice', Number(section))!;
    expect(task.expected(task.requiredUnits)).toEqual(expected);
    expect(
      checkBusinessWorkbookPractice(task, task.requiredUnits, (expected as number[]).map(String)),
    ).toEqual((expected as number[]).map(() => true));
  });
  it('rejects empty, partial, nonfinite and sub-cent answers without coercion', () => {
    const task = BOOKKEEPING_TRANSFER_CASES[0];
    for (const invalid of ['', ' ', '700USD', 'Infinity', '7e2', '700.001'])
      expect(checkBusinessWorkbookPractice(task, 6, [invalid, '300'])[0]).toBe(false);
    expect(checkBusinessWorkbookPractice(task, 6, ['700.00', '300.00'])).toEqual([true, true]);
  });
  it('bounds transfers and grades the actual transfer rather than a fixed answer', () => {
    const task = BOOKKEEPING_TRANSFER_CASES[0];
    for (const units of [-1, 21, 0.5, NaN, Infinity]) {
      expect(validPracticeUnits(units, task)).toBe(false);
      expect(checkBusinessWorkbookPractice(task, units, ['700', '300'])).toEqual([false, false]);
    }
    expect(checkBusinessWorkbookPractice(task, 5, ['700', '300'])).toEqual([false, false]);
    expect(checkBusinessWorkbookPractice(task, 5, ['750', '250'])).toEqual([true, true]);
  });
});
