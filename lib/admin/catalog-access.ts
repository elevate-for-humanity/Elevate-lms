import type { GuardedUser } from '@/lib/admin/guards';
import { hasAnyRole } from '@/lib/rbac/role-matrix';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

/** Call only after the handler's awaited apiRequireRoles guard and denial return. */
export async function getCatalogDataClient(auth: GuardedUser) {
  if (auth.error || !auth.user?.id || !auth.effectiveRoles.length) {
    throw new Error('AUTHORIZED_CATALOG_CONTEXT_REQUIRED');
  }
  return hasAnyRole(auth.effectiveRoles, ['admin', 'super_admin'], { adminOverride: false })
    ? requireAdminClient()
    : createClient();
}
