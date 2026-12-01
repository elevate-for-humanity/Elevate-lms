import 'server-only';

import type { AuthResult } from '@/lib/auth/require-role';
import { hasAnyRole } from '@/lib/rbac/role-matrix';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

/**
 * Call only after requireRole has authenticated and authorized this request.
 * Platform administrators may read global operational data using the server
 * client. Staff, org administrators and every other scoped role retain their
 * session client and RLS boundaries; a profile label is not an authority grant.
 */
export async function getAuthorizedAdminDataClient(auth: AuthResult) {
  if (!auth?.user?.id || !Array.isArray(auth.effectiveRoles) || !auth.effectiveRoles.length) {
    throw new Error('AUTHORIZED_ADMIN_DATA_CONTEXT_REQUIRED');
  }
  return hasAnyRole(auth.effectiveRoles, ['super_admin', 'admin'], { adminOverride: false })
    ? requireAdminClient()
    : createClient();
}

/** Query failures must never be rendered as a successful empty operational report. */
export function assertAdminDataAvailable(
  results: readonly ({ error?: unknown } | null | undefined)[],
  label: string,
): void {
  if (results.some((result) => !result || result.error)) {
    throw new Error(`${label} is unavailable. No empty or zero result has been certified.`);
  }
}
