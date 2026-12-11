'use server';

import { logger } from '@/lib/logger';
import { revalidatePath } from 'next/cache';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { approveApplication as runApprovalPipeline } from '@/lib/enrollment/approve';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

/**
 * Server action: approve a single application.
 *
 * Wraps lib/enrollment/approve.ts — the single canonical approval pipeline.
 * Called from the admin applications table via form action.
 */
export async function approveApplication(id: string): Promise<void> {
  // Verify the caller is an authenticated admin
  const userSupabase = await createClient();
  const verifiedSession2 = await getVerifiedUser(userSupabase);
  if (verifiedSession2.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession2.user;
  if (!user) throw new Error('Unauthorized');

  const { data: profile } = await userSupabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || !['admin', 'staff', 'org_admin'].includes(profile.role)) {
    throw new Error('Forbidden');
  }

  const db = await requireAdminClient();
  const result = await runApprovalPipeline(db, { applicationId: id });

  if (!result.success) {
    logger.error('[admin/applications/actions] approveApplication failed', undefined, {
      id,
      reason: result.error,
    });
    throw new Error(result.error ?? 'Approval failed');
  }

  logger.info('[admin/applications/actions] approved', { id, userId: result.userId });
  revalidatePath('/applications');
}

/**
 * Server action: reject an application.
 */
export async function rejectApplication(id: string): Promise<void> {
  const userSupabase = await createClient();
  const verifiedSession = await getVerifiedUser(userSupabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  if (!user) throw new Error('Unauthorized');

  const { data: profile } = await userSupabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || !['admin', 'staff', 'org_admin'].includes(profile.role)) {
    throw new Error('Forbidden');
  }

  const db = await requireAdminClient();

  // Confirm the application exists and is in a rejectable state before mutating.
  const { data: record, error: fetchError } = await db
    .from('applications')
    .select('id, status')
    .eq('id', id)
    .maybeSingle();

  if (fetchError || !record) throw new Error('Requested application is unavailable');
  if (record.status === 'rejected') throw new Error('Application already rejected');

  const { error } = await db
    .from('applications')
    .update({ status: 'rejected', updated_at: new Date().toISOString() })
    .eq('id', id);

  if (error) {
    logger.error('[admin/applications/actions] rejectApplication failed', undefined, { id });
    throw new Error('Failed to reject application');
  }

  logger.info('[admin/applications/actions] rejected', { id });
  revalidatePath('/applications');
}
