import { describe, it, expect } from 'vitest';

import { isBookkeepingLabSection } from '@/lib/lms/bookkeeping-workbook-contract';

describe('isBookkeepingLabSection', () => {
  it('mounts the lab on the exam-preparation capstone chapter (17)', () => {
    expect(isBookkeepingLabSection(17)).toBe(true);
  });

  it('mounts the lab on the main-course copy of the capstone chapter (117)', () => {
    // Dec 14, 2026: the workbook chapters were copied onto the main
    // Bookkeeping course at section_number + 100; the capstone copy is 117
    // and its lesson carries the same Month-End Lab.
    expect(isBookkeepingLabSection(117)).toBe(true);
  });

  it('mounts the lab on no other chapter', () => {
    for (const n of [1, 16, 18, 101, 116, 118, 120, 217]) {
      expect(isBookkeepingLabSection(n)).toBe(false);
    }
  });
});
