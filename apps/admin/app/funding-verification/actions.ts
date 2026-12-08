'use server';

import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { grantPaidEnrollmentAccess } from '@/lib/enrollment/paid-access.mjs';
import { revalidatePath } from 'next/cache';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

async function requireAdmin() {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  if (!user) throw new Error('Unauthorized');

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || !['admin', 'staff'].includes(profile.role)) {
    throw new Error('Forbidden');
  }

  // Admin client bypasses RLS on program_enrollments
  const db = await requireAdminClient();
  if (!db) throw new Error('Admin client failed to initialize');
  return { supabase, db, adminId: user.id };
}

export async function verifyFunding(enrollmentId: string, note?: string) {
  const { db, adminId } = await requireAdmin();

  // Capture current state before mutation for structured audit trail
  const { data: current } = await db
    .from('program_enrollments')
    .select('enrollment_state, status')
    .eq('id', enrollmentId)
    .maybeSingle();

  const verifiedAt = new Date().toISOString();
  const { data: changed, error } = await db
    .from('program_enrollments')
    .update({
      enrollment_state: 'onboarding',
      status: 'active',
      funding_verified: true,
      funding_verified_at: verifiedAt,
      funding_verified_by: adminId,
      // This verification IS the approval event for a state-funded
      // enrollment: the approved-paid admission gate
      // (lib/learner/approved-paid-admission.mjs) requires approved_at +
      // approved_by alongside verified funding, and on
      // program_enrollments those two fields are otherwise written only
      // by the manual grant-access route — so a funding-verified
      // (WIOA/WRG) learner could never pass the gate from this path and
      // bounced to /lms/access-pending. Record the verifying admin as
      // the approver in the same atomic update.
      approved_at: verifiedAt,
      approved_by: adminId,
    })
    .eq('id', enrollmentId)
    .eq('enrollment_state', 'pending_funding_verification')
    .select('id').maybeSingle();

  if (error) throw new Error(`Failed to verify: ${error.message}`);
  if (!changed) throw new Error('Enrollment state changed. Refresh before verifying funding.');

  // Stamp the access fields through the shared paid-access oracle: it
  // grants only when the row now passes the full admission gate, so a
  // row that still fails another condition (e.g. a recorded ineligible
  // eligibility_status) gets no access and stays diagnosable via the
  // gate's bounce logging.
  let accessGranted = false;
  try {
    accessGranted = await grantPaidEnrollmentAccess(db, enrollmentId);
  } catch {
    // The funding verification stands; access stamping is retryable via
    // the admin student-access repair and grant-access routes.
    accessGranted = false;
  }

  // "resolved_admin_override" distinguishes human judgment from system auto-resolution.
  // This distinction matters when auditing fraud vs legitimate admin overrides.
  await db
    .from('payment_integrity_flags')
    .update({
      resolved_at: new Date().toISOString(),
      resolved_by: adminId,
      resolution_type: 'resolved_admin_override',
      resolution_note: note?.trim() || 'Funding verified by admin',
    })
    .eq('entity_type', 'program_enrollment').eq('entity_id', enrollmentId)
    .is('resolved_at', null);

  await db.from('audit_logs').insert({
    actor_id: adminId,
    actor_role: 'admin',
    action: 'funding.verified',
    resource_type: 'enrollment',
    resource_id: enrollmentId,
    metadata: {
      previous_state: current?.enrollment_state ?? null,
      new_state: 'onboarding',
      previous_status: current?.status ?? null,
      new_status: 'active',
      note: note?.trim() || null,
      resolution_type: 'resolved_admin_override',
      access_granted: accessGranted,
    },
  });

  revalidatePath('/funding-verification');
}

export async function rejectFunding(enrollmentId: string, reason: string) {
  // Reason is required — no silent rejections. Admins must document why.
  if (!reason?.trim()) {
    throw new Error('A reason is required when rejecting funding verification.');
  }

  const { db, adminId } = await requireAdmin();

  const { data: current } = await db
    .from('program_enrollments')
    .select('enrollment_state, status')
    .eq('id', enrollmentId)
    .maybeSingle();

  const { data: changed, error } = await db
    .from('program_enrollments')
    .update({
      enrollment_state: 'revoked',
      status: 'revoked',
      revoked_at: new Date().toISOString(),
      revoked_by: adminId,
      revocation_reason: reason.trim(),
    })
    .eq('id', enrollmentId)
    .eq('enrollment_state', 'pending_funding_verification')
    .select('id').maybeSingle();

  if (error) throw new Error(`Failed to reject: ${error.message}`);
  if (!changed) throw new Error('Enrollment state changed. Refresh before rejecting funding.');

  await db
    .from('payment_integrity_flags')
    .update({
      resolved_at: new Date().toISOString(),
      resolved_by: adminId,
      resolution_type: 'resolved_admin_override',
      resolution_note: reason.trim(),
    })
    .eq('entity_type', 'program_enrollment').eq('entity_id', enrollmentId)
    .is('resolved_at', null);

  await db.from('audit_logs').insert({
    actor_id: adminId,
    actor_role: 'admin',
    action: 'funding.rejected',
    resource_type: 'enrollment',
    resource_id: enrollmentId,
    metadata: {
      previous_state: current?.enrollment_state ?? null,
      new_state: 'revoked',
      previous_status: current?.status ?? null,
      new_status: 'revoked',
      reason: reason.trim(),
      resolution_type: 'resolved_admin_override',
    },
  });

  revalidatePath('/funding-verification');
}
