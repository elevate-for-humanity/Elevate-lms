export const BOOKKEEPING_COURSE_ID = '5a72b6d1-6a05-4294-832b-0a836ac4a74d';
export const BOOKKEEPING_WORKBOOK_SLUG = 'intuit-bookkeeping-guided-practice';

/**
 * Workbook sections that carry the scored Month-End Lab. Section 17 is the
 * exam-preparation course's capstone chapter. On Dec 14, 2026 the workbook's
 * chapters were also copied onto the main Bookkeeping course's lessons at
 * section_number + 100, so the same capstone chapter is section 117 there.
 * Both copies point at lessons whose stored content carries the lab, and
 * both must mount it — every other section renders no lab panel.
 */
export function isBookkeepingLabSection(sectionNumber: number): boolean {
  return sectionNumber === 17 || sectionNumber === 117;
}

/** The original payroll practice chapter and its main-course copy. */
export function isBookkeepingPayrollSection(sectionNumber: number): boolean {
  return sectionNumber === 11 || sectionNumber === 111;
}

export const BOOKKEEPING_INSTRUCTOR = {
  id: 'angela-thompson',
  name: 'Angela Thompson',
  avatar: '/images/team/instructors/instructor-business.jpg',
} as const;
