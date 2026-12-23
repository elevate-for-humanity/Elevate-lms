import 'server-only';

import type { SupabaseClient } from '@/lib/supabase';
/** Course metadata scope, matching direct and program-based enrollment grants.
 * This never unlocks instruction: lesson access and pacing remain authoritative.
 */
export async function loadLearnerCourseIds(
  db: SupabaseClient,
  userId: string,
  includeCompleted = false,
) {
  const statuses = [
    'active',
    'enrolled',
    'in_progress',
    'confirmed',
    ...(includeCompleted ? ['completed'] : []),
  ];
  const [programs, direct] = await Promise.all([
    db
      .from('program_enrollments')
      .select('course_id,program_id')
      .or(`user_id.eq.${userId},student_id.eq.${userId}`)
      .in('status', statuses)
      .is('revoked_at', null),
    db
      .from('course_enrollments')
      .select('course_id')
      .eq('student_id', userId)
      .in('status', statuses),
  ]);
  if (programs.error) throw programs.error;
  if (direct.error) throw direct.error;
  const programIds = [
    ...new Set((programs.data || []).map((row) => row.program_id).filter(Boolean)),
  ];
  const links = programIds.length
    ? await db.from('program_courses').select('course_id').in('program_id', programIds)
    : { data: [], error: null };
  if (links.error) throw links.error;
  const candidateIds = [
    ...new Set(
      [
        ...(programs.data || []).map((row) => row.course_id),
        ...(direct.data || []).map((row) => row.course_id),
        ...(links.data || []).map((row) => row.course_id),
      ].filter(Boolean),
    ),
  ] as string[];
  if (!candidateIds.length) return candidateIds;
  // One-path guarantee (Dec 23, 2026): a retired (archived) course never
  // appears in a learner's course list, even when a stale pointer
  // survives the retirement — a program_enrollments.course_id still
  // naming it, a program_courses link the retirement missed, or a direct
  // enrollment row left behind. The Dec 22 EPA 608 retirement left all
  // three behind for HVAC, so every HVAC learner's list carried the
  // archived course next to its live replacement. Direct-URL resolution
  // (courseResolvesFor) is unchanged; this filter governs only what the
  // dashboard / player / Resume Learning list as the learner's courses.
  // Only 'archived' is excluded: a draft/inactive canonical course that
  // a live cohort is enrolled in (e.g. QBCU) still lists.
  const { data: courseRows, error: courseError } = await db
    .from('courses')
    .select('id,status')
    .in('id', candidateIds);
  if (courseError) throw courseError;
  const archivedIds = new Set(
    (courseRows || [])
      .filter((row) => row.status === 'archived')
      .map((row) => row.id),
  );
  return candidateIds.filter((id) => !archivedIds.has(id));
}
