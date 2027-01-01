// The phone system has exactly one workspace: the row linked to it by
// phone_system_id. Every surface (Admin configuration, holder meetings,
// SMS routing) resolves that workspace FIRST. A tenant-scoped row is only
// a legacy fallback for a workspace that is not linked yet — resolving
// tenant-first is what split the platform onto the Dec-14 duplicate
// (tenant row, phone_system_id NULL, no extensions) while the
// phone-system workspace held every extension.
export async function findPhoneWorkspace(db: any, tenantId: string | null, platformAdmin: boolean, phoneSystemId: string) {
  if (phoneSystemId) {
    const { data, error } = await db.from('communication_workspaces').select('*').eq('phone_system_id', phoneSystemId).limit(1).maybeSingle();
    if (error) throw new Error(error.message);
    if (data) return data;
  }
  let query = db.from('communication_workspaces').select('*').limit(1);
  query = tenantId ? query.eq('tenant_id', tenantId) : query.is('tenant_id', null);
  const { data: tenantWorkspace, error } = await query.maybeSingle();
  if (error) throw new Error(error.message);
  return tenantWorkspace ?? null;
}
/** An existing workspace retains its scope; only a not-yet-created one takes the actor's. */
export function phoneWorkspaceTenant(workspace: { tenant_id: string | null } | null, actorTenantId: string | null): string | null {
  return workspace ? workspace.tenant_id : actorTenantId;
}
