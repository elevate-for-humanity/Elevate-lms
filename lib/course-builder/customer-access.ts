import 'server-only';
import { requireAdminClient } from '@/lib/supabase/admin';
import { resolveTenantIdForUser } from '@/lib/platform/resolve-tenant-for-user';
import { getOrganizationFeatures, organizationHasFeature } from '@/lib/platform/organization-features';

export class CustomerCourseAccessError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/** A paid workspace owner is a customer, not a platform administrator. */
export async function customerCourseAccess(userId: string) {
  const db = await requireAdminClient();
  const tenantId = await resolveTenantIdForUser(userId);
  if (!tenantId) throw new CustomerCourseAccessError(403, 'Set up your subscribed workspace before opening Course Builder.');
  const membership = await db.from('tenant_memberships').select('role').eq('tenant_id', tenantId).eq('user_id', userId).maybeSingle();
  if (membership.error) throw new Error('Workspace membership could not be verified.');
  let authorized = ['owner', 'admin'].includes(membership.data?.role || '');
  if (!authorized) {
    const current = await db.from('tenant_members').select('tenant_role').eq('tenant_id', tenantId).eq('user_id', userId).eq('status', 'active').maybeSingle();
    if (current.error) throw new Error('Workspace membership could not be verified.');
    authorized = ['owner', 'admin'].includes(current.data?.tenant_role || '');
  }
  if (!authorized) throw new CustomerCourseAccessError(403, 'Your workspace owner must authorize course authoring access.');
  const entitlements = await getOrganizationFeatures(tenantId, db);
  if (!organizationHasFeature(entitlements, 'course_builder') || !entitlements.billingOrganizationId)
    throw new CustomerCourseAccessError(402, 'Your workspace needs an active Course Builder plan.');
  return { db, tenantId, organizationId: entitlements.billingOrganizationId, userId };
}
