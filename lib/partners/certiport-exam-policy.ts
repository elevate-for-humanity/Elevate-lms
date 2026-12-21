/** Internal Elevate identifiers, NOT vendor ordering SKUs or Compass exam IDs. */
export const CERTIPORT_CODE_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'QB-ONLINE': 'QBOCU',
});

export function canonicalCertiportCode(value: string): string {
  return Object.hasOwn(CERTIPORT_CODE_ALIASES, value) ? CERTIPORT_CODE_ALIASES[value]! : value;
}

/** Desktop remains readable in historical records, but is not a bookkeeping target. */
export const PROGRAM_CERTIPORT_MAP: Readonly<Record<string, readonly string[]>> = Object.freeze({
  bookkeeping: Object.freeze(['ICBP', 'QBOCU']),
  'it-help-desk': Object.freeze(['ITS-NETWORKING', 'ITS-CYBERSECURITY']),
  entrepreneurship: Object.freeze(['ESB-V2-US']),
});

export function certiportCodesForProgram(programSlug: string): string[] {
  return Object.hasOwn(PROGRAM_CERTIPORT_MAP, programSlug)
    ? [...PROGRAM_CERTIPORT_MAP[programSlug]!] : [];
}

/** Require BOTH the program and the exact enrolled course to support the selected exam. */
export function isEnrolledCertiportExam(programSlug: string, courseExamCodes: readonly string[], examCode: string): boolean {
  const canonical = canonicalCertiportCode(examCode);
  return certiportCodesForProgram(programSlug).includes(canonical)
    && courseExamCodes.some(code => canonicalCertiportCode(code) === canonical);
}

/** Reviewed published replacement catalogue, read-only inspection 2026-12-21.
 * This course has ICBP objective provenance but no partner_exam_code lessons.
 * Match immutable identity AND source version; never infer an exam from a title.
 */
export function reviewedCertiportCourseCodes(course: {
  id: string; program_id: string | null; status: string;
  metadata: { sourceVersion?: string; ownerWithdrawal?: unknown } | null;
} | null, programId: string): string[] {
  if (course?.id !== '5a72b6d1-6a05-4294-832b-0a836ac4a74d'
    || course.program_id !== 'bd503ebf-d8e1-4c79-9efe-a72c001589b4'
    || course.program_id !== programId || course.status !== 'published'
    || course.metadata?.sourceVersion !== 'icbp-elevate-rebuild-2026-10-31-v1'
    || course.metadata?.ownerWithdrawal) return [];
  return ['ICBP'];
}
