import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Course resolution for direct URLs (Dec 7, 2026, X1).
 *
 * Root cause of the direct-link 404s: the course landing and lesson
 * pages required `is_active = true` on the course row for every
 * non-preview load, while admin preview bypassed the flag and My
 * Courses resolved the same courses without it. Any published or
 * enrolled course whose is_active flag had drifted (Barbering–Level 1,
 * Career, Esthetician, Nail, Culinary, EPA, Tax Prep, Automotive, …)
 * 404'd on direct navigation for the very students enrolled in it.
 *
 * Resolution rule now: a course page resolves when the course is
 * published, OR when the signed-in user is enrolled in the course
 * (course_enrollments) or in the course's program
 * (program_enrollments). The enrollment check runs on the admin client
 * so RLS on the user client cannot manufacture a false 404. Anything
 * else stays notFound() — unpublished, unenrolled courses are not
 * disclosed.
 *
 * Dec 14, 2026: the direct-enrollment check queried course_enrollments
 * by `user_id`, a column that table does not have (it keys on
 * `student_id` — see the baseline schema and every other reader:
 * loadLearnerCourseIds, verifyCourseAccess, the admission fallback).
 * PostgREST rejected the query, data came back null, and the check
 * silently never matched — so a learner enrolled ONLY through a
 * course_enrollments row (verified paid store fulfillment, a manual
 * course assignment like the Dec 7, 2026 HVAC fix) still 404'd on any
 * course whose status was not exactly 'published', the very drift the
 * X1 rule exists to survive. The program check likewise missed rows
 * keyed by student_id only. Both checks now use the canonical keys and
 * the same live-enrollment contract as verifyCourseAccess (active
 * statuses, not revoked).
 */
const LIVE_ENROLLMENT_STATUSES = ['active', 'enrolled', 'in_progress', 'confirmed', 'completed'];

export async function userHasCourseAccess(
  adminDb: SupabaseClient,
  userId: string,
  course: { id: string; program_id?: string | null },
): Promise<boolean> {
  const { data: courseEnrollments } = await adminDb
    .from('course_enrollments')
    .select('id')
    .eq('student_id', userId)
    .eq('course_id', course.id)
    .is('revoked_at', null)
    .in('status', LIVE_ENROLLMENT_STATUSES)
    .limit(1);
  if (courseEnrollments?.length) return true;
  if (course.program_id) {
    const { data: programEnrollments } = await adminDb
      .from('program_enrollments')
      .select('id')
      .or(`user_id.eq.${userId},student_id.eq.${userId}`)
      .eq('program_id', course.program_id)
      .is('revoked_at', null)
      .in('status', LIVE_ENROLLMENT_STATUSES)
      .limit(1);
    if (programEnrollments?.length) return true;
  }
  return false;
}

export function courseResolvesFor(
  course: { status?: string | null },
  hasAccess: boolean,
): boolean {
  return course.status === 'published' || hasAccess;
}
