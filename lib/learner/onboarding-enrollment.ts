import { OPERATIONAL_ENROLLMENT_STATUSES } from '@/lib/enrollment/enrollment-flow';

/** Program requirements belong to program_enrollments, never partner/course IDs. */
export function selectOnboardingEnrollment<T extends { source_table: string; status: string }>(
  enrollments: readonly T[],
): T | null {
  const programs = enrollments.filter((row) => row.source_table === 'program_enrollments');
  return (
    programs.find((row) =>
      ['active', 'enrolled', 'in_progress', 'pending'].includes(row.status.toLowerCase()),
    ) ??
    programs[0] ??
    null
  );
}

type ProgramCardEnrollment = {
  id: string;
  status: string;
  enrolled_at: string;
  program_id: string | null;
  program_slug: string | null;
};

export function selectProgramCardEnrollments<T extends ProgramCardEnrollment>(rows: T[]): T[] {
  const active = new Set<string>(OPERATIONAL_ENROLLMENT_STATUSES);
  const priority = (status: string) =>
    active.has(status)
      ? 0
      : ['funded', 'orientation', 'onboarding', 'pending'].includes(status)
        ? 1
        : ['completed', 'graduated'].includes(status)
          ? 2
          : 3;
  // Resolve older slug-only rows to their program ID when another enrollment
  // identifies it. Keep distinct IDs separate if a stale slug is ambiguous.
  const idsBySlug = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!row.program_slug || !row.program_id) continue;
    const ids = idsBySlug.get(row.program_slug) ?? new Set<string>();
    ids.add(row.program_id);
    idsBySlug.set(row.program_slug, ids);
  }
  const seen = new Set<string>();
  return [...rows]
    .sort(
      (a, b) =>
        priority(a.status) - priority(b.status) ||
        (Date.parse(b.enrolled_at) || 0) - (Date.parse(a.enrolled_at) || 0) ||
        a.id.localeCompare(b.id),
    )
    .filter((row) => {
      const ids = row.program_slug ? idsBySlug.get(row.program_slug) : undefined;
      const id = row.program_id || (ids?.size === 1 ? [...ids][0] : null);
      const key = id
        ? `id:${id}`
        : row.program_slug
          ? `slug:${row.program_slug}`
          : `enrollment:${row.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}
