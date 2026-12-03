import type { SupabaseClient } from '@supabase/supabase-js';
import { OPERATIONAL_ENROLLMENT_STATUSES } from '@/lib/enrollment/enrollment-flow';
import { portalPathForProgramSlug } from '@/lib/portal/apprenticeship-portal-paths';
import { PORTAL_MAP } from '@/lib/routing/portal-map';
import { hasAuthorizedLearnerOnboarding } from '@/lib/enrollment/onboarding-access';

const STOPPED = new Set(['withdrawn', 'cancelled', 'rejected', 'revoked', 'suspended', 'inactive']);

/** Current enrollment beats profile caches, role aliases, and old bookmarks.
 * Resolves navigation only; every destination retains its authorization gate.
 */
export async function resolveAssignedLearnerHome(db: SupabaseClient, userId: string): Promise<string | null> {
  const { data, error } = await db
    .from('program_enrollments')
    .select('program_slug,program_id,status,enrollment_state')
    .or(`user_id.eq.${userId},student_id.eq.${userId}`)
    .in('status', [...OPERATIONAL_ENROLLMENT_STATUSES])
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) throw error;
  const enrollment = (data || []).find(row =>
    (OPERATIONAL_ENROLLMENT_STATUSES as readonly string[]).includes(String(row.status || '').toLowerCase()) &&
    !STOPPED.has(String(row.enrollment_state || '').toLowerCase()),
  );
  if (!enrollment) {
    // An authorized onboarding enrollment owns the learner's next action even
    // while funding is pending. Resolve it from enrollment, never from another
    // application or an old cached program. Existing active programs keep their
    // operational home; this destination only permits completing information.
    const { data: onboardingRows, error: onboardingError } = await db
      .from('program_enrollments')
      .select('status,enrollment_state,revoked_at,cancelled_at,suspended_at,refunded_at')
      .or(`user_id.eq.${userId},student_id.eq.${userId}`)
      .in('enrollment_state', ['onboarding', 'orientation'])
      .order('created_at', { ascending: false })
      .limit(1);
    if (onboardingError) throw onboardingError;
    const onboarding = onboardingRows?.[0];
    return onboarding && ['onboarding', 'orientation'].includes(onboarding.enrollment_state) &&
      hasAuthorizedLearnerOnboarding(onboarding) ? '/onboarding/learner' : null;
  }
  let programSlug = enrollment.program_slug;
  let programType = '';
  if (enrollment.program_id && !portalPathForProgramSlug(programSlug)) {
    const { data: program, error: programError } = await db
      .from('programs')
      .select('slug,program_type')
      .eq('id', enrollment.program_id)
      .maybeSingle();
    if (programError) throw programError;
    programSlug ||= program?.slug;
    programType = program?.program_type || '';
  }
  const path = portalPathForProgramSlug(programSlug);
  if (path) {
    const url = new URL(path, PORTAL_MAP.lms.host);
    return url.pathname + url.search;
  }
  return programType.toLowerCase().trim() === 'apprenticeship'
    ? PORTAL_MAP.apprentice.defaultPath
    : PORTAL_MAP.lms.defaultPath;
}
