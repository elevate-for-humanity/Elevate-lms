import { logger } from '@/lib/logger';
import { requireAdminClient } from '@/lib/supabase/admin';
import { setAuditContext } from '@/lib/audit-context';

async function getSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('Supabase configuration missing');
  }
  return await requireAdminClient();
}

export async function revokeEntitlement(userId: string, entitlementCode: string) {
  const supabase = await getSupabaseAdmin();
  await setAuditContext(supabase, { systemActor: 'entitlement_revocation' });
  const { error } = await supabase
    .from('store_entitlements')
    .update({
      revoked_at: new Date().toISOString(),
      revoke_reason: 'refund',
    })
    .eq('user_id', userId)
    .eq('entitlement_code', entitlementCode);

  if (error) {
    logger.error('Error revoking entitlement:', error);
    throw error;
  }

  return { success: true };
}

export async function revokeLmsAccess(userId: string, courseId: string) {
  const supabase = await getSupabaseAdmin();
  await setAuditContext(supabase, { systemActor: 'entitlement_revocation' });
  const { error } = await supabase
    .from('course_enrollments')
    .update({
      status: 'revoked',
      revoked_at: new Date().toISOString(),
      revoke_reason: 'refund',
    })
    .eq('user_id', userId)
    .eq('course_id', courseId);

  if (error) {
    logger.error('Error revoking LMS access:', error);
    throw error;
  }

  return { success: true };
}

export async function revokeAllAccessForPayment(userId: string, paymentIntentId: string) {
  const supabase = await getSupabaseAdmin();
  await setAuditContext(supabase, { systemActor: 'entitlement_revocation' });
  // Revoke all entitlements tied to this payment
  const { error: entitlementError } = await supabase
    .from('store_entitlements')
    .update({
      revoked_at: new Date().toISOString(),
      revoke_reason: 'refund',
    })
    .eq('user_id', userId)
    .eq('provider_payment_intent_id', paymentIntentId);

  if (entitlementError) {
    logger.error('Error revoking entitlements:', entitlementError);
  }

  // Revoke any enrollments tied to this payment
  const { error: enrollmentError } = await supabase
    .from('program_enrollments')
    .update({
      status: 'refunded',
      refunded_at: new Date().toISOString(),
    })
    .eq('user_id', userId)
    .eq('provider_payment_intent_id', paymentIntentId);

  if (enrollmentError) {
    logger.error('Error revoking enrollments:', enrollmentError);
  }

  return { success: true };
}
