import 'server-only';
import { requireAdminClient } from '@/lib/supabase/admin';
import { resolveTenantIdForUser } from '@/lib/platform/resolve-tenant-for-user';
import { getOrganizationFeatures, organizationHasFeature } from '@/lib/platform/organization-features';

export class CustomerCourseAccessError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/** A subscribed workspace owner is a customer, not a platform administrator. */
export async function customerCourseAccess(userId: string) {
  const db = await requireAdminClient();
  const preferred = await resolveTenantIdForUser(userId);
  // A learner profile can point to Elevate while its owner separately buys a
  // Store workspace. That pointer must not hide the customer's paid workspace.
  const [legacyOwners, currentOwners] = await Promise.all([
    db.from('tenant_memberships').select('tenant_id').eq('user_id', userId).in('role', ['owner', 'admin']).order('created_at', { ascending: false }).limit(100),
    db.from('tenant_members').select('tenant_id').eq('user_id', userId).eq('status', 'active').in('tenant_role', ['owner', 'admin']).order('created_at', { ascending: false }).limit(100),
  ]);
  if (legacyOwners.error || currentOwners.error) throw new Error('Workspace membership could not be verified.');
  const candidates = [...new Set([preferred, ...(currentOwners.data || []).map(row => row.tenant_id), ...(legacyOwners.data || []).map(row => row.tenant_id)].filter((id): id is string => typeof id === 'string' && Boolean(id)))];
  let hasAuthorWorkspace = false;
  for (const tenantId of candidates) {
    // A revoked current membership must not be resurrected by a legacy row.
    const current = await db.from('tenant_members').select('tenant_role,status').eq('tenant_id', tenantId).eq('user_id', userId).maybeSingle();
    if (current.error) throw new Error('Workspace membership could not be verified.');
    let authorized = current.data?.status === 'active' && ['owner', 'admin'].includes(current.data?.tenant_role || '');
    if (!current.data) {
      const legacy = await db.from('tenant_memberships').select('role').eq('tenant_id', tenantId).eq('user_id', userId).maybeSingle();
      if (legacy.error) throw new Error('Workspace membership could not be verified.');
      authorized = ['owner', 'admin'].includes(legacy.data?.role || '');
    }
    if (!authorized) continue;
    hasAuthorWorkspace = true;
    const entitlements = await getOrganizationFeatures(tenantId, db);
    if (organizationHasFeature(entitlements, 'course_builder') && entitlements.billingOrganizationId)
      return { db, tenantId, organizationId: entitlements.billingOrganizationId, userId };
  }
  throw new CustomerCourseAccessError(hasAuthorWorkspace ? 402 : 403, hasAuthorWorkspace
    ? 'Your workspace needs an active Course Builder plan.'
    : 'Set up your subscribed workspace or ask its owner to authorize course authoring access.');
}
