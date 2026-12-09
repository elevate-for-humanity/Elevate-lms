/**
 * Programs a learner may upload credential evidence for.
 *
 * Before this resolver existed, the credential upload page and its API route
 * accepted ONLY programs with a `program_enrollments` row. Most LMS learners
 * hold `course_enrollments` instead (1,451 of 1,522 course-enrolled students
 * on 2026-12-09 had no program enrollment; 235 of the 248 students in the
 * EPA 608 course were locked out), so a student who passed an external
 * credential through a course had no way to submit the evidence — the page
 * offered no eligible program and the API returned 403.
 *
 * Eligibility now follows the platform's own enrollment semantics (the same
 * resolution `getUserEnrollments` performs for the dashboard):
 * - a non-revoked `program_enrollments` row for the program, or
 * - a `course_enrollments` row in an operational status (the course-access
 *   guards' list: active, enrolled, in_progress, confirmed, completed) and
 *   not revoked, for a course that belongs to the program, via
 *   `courses.program_id` or a `program_courses` link.
 *
 * Revoked enrollments never confer eligibility. The caller passes an admin
 * (service) client; the learner identity is always the authenticated user id
 * supplied by the caller, never request input.
 */

export type CredentialUploadProgram = { id: string; label: string };

type Row = Record<string, any>;

type QueryResult = { data: Row[] | null; error: { message: string } | null };

export interface CredentialUploadProgramSource {
  from(table: string): any;
}

function formatSlug(slug: string): string {
  return slug
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export async function getCredentialUploadPrograms(
  db: CredentialUploadProgramSource,
  userId: string,
): Promise<{ programs: CredentialUploadProgram[]; error: string | null }> {
  const programEnrollmentsResult: QueryResult = await db
    .from('program_enrollments')
    .select('program_id,title,program_slug')
    .or(`user_id.eq.${userId},student_id.eq.${userId}`)
    .is('revoked_at', null)
    .not('program_id', 'is', null);
  if (programEnrollmentsResult.error) {
    return { programs: [], error: programEnrollmentsResult.error.message };
  }

  const courseEnrollmentsResult: QueryResult = await db
    .from('course_enrollments')
    .select('course_id')
    .eq('student_id', userId)
    .is('revoked_at', null)
    // Same operational-status list the platform's course-access guards use
    // (lib/guards/course-access.ts, lib/authGuards.ts): a pending, withdrawn,
    // or suspended course enrollment confers no upload eligibility.
    .in('status', ['active', 'enrolled', 'in_progress', 'confirmed', 'completed'])
    .not('course_id', 'is', null);
  if (courseEnrollmentsResult.error) {
    return { programs: [], error: courseEnrollmentsResult.error.message };
  }

  const courseIds = [
    ...new Set((courseEnrollmentsResult.data ?? []).map((row) => row.course_id).filter(Boolean)),
  ] as string[];

  const courseProgramIds = new Set<string>();
  if (courseIds.length) {
    const [coursesResult, linksResult]: QueryResult[] = await Promise.all([
      db.from('courses').select('id,program_id').in('id', courseIds),
      db.from('program_courses').select('program_id,course_id').in('course_id', courseIds),
    ]);
    if (coursesResult.error) return { programs: [], error: coursesResult.error.message };
    if (linksResult.error) return { programs: [], error: linksResult.error.message };
    for (const course of coursesResult.data ?? []) {
      if (course.program_id) courseProgramIds.add(course.program_id);
    }
    for (const link of linksResult.data ?? []) {
      if (link.program_id) courseProgramIds.add(link.program_id);
    }
  }

  const enrollmentTitles = new Map<string, string>();
  for (const row of programEnrollmentsResult.data ?? []) {
    if (row.program_id && !enrollmentTitles.has(row.program_id)) {
      enrollmentTitles.set(row.program_id, row.title || (row.program_slug ? formatSlug(row.program_slug) : ''));
    }
  }

  const orderedIds: string[] = [];
  const seen = new Set<string>();
  for (const id of [...enrollmentTitles.keys(), ...courseProgramIds]) {
    if (!seen.has(id)) {
      seen.add(id);
      orderedIds.push(id);
    }
  }
  if (!orderedIds.length) return { programs: [], error: null };

  const programsResult: QueryResult = await db
    .from('programs')
    .select('id,title,name,slug')
    .in('id', orderedIds);
  if (programsResult.error) return { programs: [], error: programsResult.error.message };
  const programsById = new Map<string, Row>(
    (programsResult.data ?? []).map((program) => [program.id, program]),
  );

  const programs = orderedIds.map((id) => {
    const program = programsById.get(id);
    const label =
      program?.title ||
      program?.name ||
      enrollmentTitles.get(id) ||
      (program?.slug ? formatSlug(program.slug) : '') ||
      'Enrolled program';
    return { id, label };
  });

  return { programs, error: null };
}
