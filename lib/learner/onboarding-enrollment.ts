import { OPERATIONAL_ENROLLMENT_STATUSES } from '@/lib/enrollment/enrollment-flow';
import { compareEnrollmentRecency } from '@/lib/learner/hero-course';

/** Program requirements belong to program_enrollments, never partner/course IDs. */
export function selectOnboardingEnrollment<
  T extends {
    source_table: string;
    status: string;
    enrollment_id?: string;
    created_at?: string;
    updated_at?: string | null;
  },
>(enrollments: readonly T[]): T | null {
  const programs = enrollments.filter((row) => row.source_table === 'program_enrollments');
  // Deterministic pick (Dec 7, 2026): previously the first active program
  // row in caller order won, so the enrollment that owns requirements and
  // agreements could change with the database's row order. Rows are now
  // ordered by the shared recency order (most recent activity, id
  // tiebreak) before the active-status preference is applied.
  const ordered = [...programs].sort((a, b) =>
    compareEnrollmentRecency(
      {
        enrollment_id: a.enrollment_id ?? '',
        created_at: a.created_at ?? '',
        updated_at: a.updated_at ?? null,
      },
      {
        enrollment_id: b.enrollment_id ?? '',
        created_at: b.created_at ?? '',
        updated_at: b.updated_at ?? null,
      },
    ),
  );
  return (
    ordered.find((row) =>
      ['active', 'enrolled', 'in_progress', 'pending'].includes(row.status.toLowerCase()),
    ) ??
    ordered[0] ??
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
