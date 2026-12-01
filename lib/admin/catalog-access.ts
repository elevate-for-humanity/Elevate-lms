import { apiRequireRoles } from '@/lib/admin/guards';
import { hasAnyRole } from '@/lib/rbac/role-matrix';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

/** Effective session roles include archived-role scoping and privileged MFA checks. */
export async function authorizeAdminCatalog(request: Request) {
  const auth = await apiRequireRoles(request, ['admin', 'staff']);
  if (auth.error) return { error: auth.error, db: null } as const;
  const db = hasAnyRole(auth.effectiveRoles, ['admin', 'super_admin'], { adminOverride: false })
    ? await requireAdminClient()
    : await createClient();
  return { error: null, db } as const;
}
