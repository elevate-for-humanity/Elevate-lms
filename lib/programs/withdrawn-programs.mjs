// Owner withdrawal list.
// 2026-12-06: Bookkeeping was reinstated by the owner (actively enrolling;
// public name "Financial Literacy/Bookkeeping", slug 'bookkeeping'). All
// bookkeeping slugs, title variants, and its program ID were removed from
// this list so the program is reachable in the public catalog, its program
// page, and the application/enrollment flow. The separate
// 'financial-literacy' pathway entry remains withdrawn per the earlier
// owner withdrawal; retain its instructional sources and learner records
// privately.
export const WITHDRAWN_PROGRAM_SLUGS = new Set([
  'financial-literacy',
]);
export function isWithdrawnProgram(value) {
  return typeof value === 'string' && WITHDRAWN_PROGRAM_SLUGS.has(value.toLowerCase().trim());
}
export function isWithdrawnProgramRequest(pathname, program) {
  const segments = pathname.toLowerCase().split('/').filter(Boolean);
  if (['programs', 'enroll', 'courses'].includes(segments[0]) && isWithdrawnProgram(segments[1])) return true;
  return (segments[0] === 'apply' || segments[0] === 'enroll') && isWithdrawnProgram(program);
}
