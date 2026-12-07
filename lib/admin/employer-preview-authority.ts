import type { SupabaseClient } from '@supabase/supabase-js';
import { enforceArchivedHostShopScope } from '@/lib/auth/require-role';
import { hasAnyRole, normalizeRoles } from '@/lib/rbac/role-matrix';

export const EMPLOYER_PREVIEW_ROLES = ['admin', 'super_admin'] as const;

export function canPreviewEmployer(roles: readonly string[]): boolean {
  return hasAnyRole(roles, EMPLOYER_PREVIEW_ROLES, { adminOverride: false });
}

/** A signed handoff identifies its issuer. Check that actor's current authority on every use. */
export async function readEmployerPreviewActor(db: SupabaseClient, actorId: string) {
  const [profile, grants] = await Promise.all([
    db.from('profiles').select('id,role,email,is_active,suspended').eq('id', actorId).maybeSingle(),
    db.from('user_roles').select('roles(name)').eq('user_id', actorId),
  ]);
  if (profile.error || grants.error) throw new Error('EMPLOYER_PREVIEW_AUTHORITY_UNAVAILABLE');
  const actor = profile.data;
  if (!actor?.id || actor.is_active === false || actor.suspended === true) return null;
  const extra = (grants.data ?? []).flatMap(row => Array.isArray(row.roles) ? row.roles : [row.roles])
    .map(role => role?.name);
  const roles = await enforceArchivedHostShopScope(actorId, actor.role, normalizeRoles([actor.role, ...extra]));
  return canPreviewEmployer(roles) ? actor : null;
}
