/** Onboarding access permits completing information, never course or funding clearance. */
export function hasAuthorizedLearnerOnboarding(
  enrollment: {
    status?: string | null;
    enrollment_state?: string | null;
    revoked_at?: string | null;
    cancelled_at?: string | null;
    suspended_at?: string | null;
    refunded_at?: string | null;
  } | null | undefined,
): boolean {
  if (!enrollment) return false;
  if (enrollment.revoked_at || enrollment.cancelled_at || enrollment.suspended_at || enrollment.refunded_at) return false;
  const status = String(enrollment.status || '').toLowerCase();
  const state = String(enrollment.enrollment_state || '').toLowerCase();
  const blocked = ['cancelled', 'canceled', 'rejected', 'withdrawn', 'suspended', 'revoked', 'inactive', 'refunded'];
  if (blocked.includes(status) || blocked.includes(state)) return false;
  return ['onboarding', 'orientation', 'enrolled', 'active'].includes(state);
}
