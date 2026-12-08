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
 */
export async function userHasCourseAccess(
  adminDb: SupabaseClient,
  userId: string,
  course: { id: string; program_id?: string | null },
): Promise<boolean> {
  const { data: courseEnrollments } = await adminDb
    .from('course_enrollments')
    .select('id')
    .eq('user_id', userId)
    .eq('course_id', course.id)
    .limit(1);
  if (courseEnrollments?.length) return true;
  if (course.program_id) {
    const { data: programEnrollments } = await adminDb
      .from('program_enrollments')
      .select('id')
      .eq('user_id', userId)
      .eq('program_id', course.program_id)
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
