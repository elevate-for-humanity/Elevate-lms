import { requireAdminClient } from '@/lib/supabase/admin';

type AdminClient = Awaited<ReturnType<typeof requireAdminClient>>;

// Theory Timeclock scope (dashboard scoping fix, 2026-12-02): the clock
// belongs only to learners the theory session route would actually
// track — an active apprentice profile or an active theory schedule for
// the course (the same test POST /api/theory/session applies). Scope is
// resolved server-side, never by a client fetch on page-open, so a
// non-apprentice learner (e.g. a bookkeeping student) is never shown a
// clock-in that does not apply to them.
export async function resolveTheoryClockApplies(
  adminDb: AdminClient,
  userId: string,
  courseIds: string[],
): Promise<boolean> {
  const [apprenticeScope, scheduleScope] = await Promise.all([
    adminDb
      .from('apprentices')
      .select('id')
      .eq('user_id', userId)
      .eq('status', 'active')
      .maybeSingle(),
    courseIds.length
      ? adminDb
          .from('apprenticeship_theory_schedules')
          .select('id')
          .eq('user_id', userId)
          .in('course_id', courseIds)
          .eq('active', true)
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  return Boolean(apprenticeScope.data || scheduleScope.data);
}
