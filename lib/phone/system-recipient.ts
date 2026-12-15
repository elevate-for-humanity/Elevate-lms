/**
 * A phone system can serve more than one communications workspace. Route by
 * its unique enabled extension, never by an arbitrary first workspace.
 * The persisted extension assignment remains the recipient authority.
 */
export async function findPhoneSystemExtension(db: any, phoneSystemId: string, extension: string) {
  const { data, error } = await db
    .from('communication_extensions')
    .select('id,workspace_id,extension,enabled,profile_id,display_name,department,ring_mode,communication_workspaces!inner(id,phone_system_id)')
    .eq('communication_workspaces.phone_system_id', phoneSystemId)
    .eq('extension', extension)
    .eq('enabled', true)
    .maybeSingle();
  // maybeSingle deliberately rejects duplicate enabled routes across workspaces.
  if (error) throw new Error('extension_lookup_unavailable');
  if (!data) return null;
  const workspace = data.communication_workspaces;
  if (!workspace || Array.isArray(workspace) || workspace.phone_system_id !== phoneSystemId ||
      !workspace.id || workspace.id !== data.workspace_id || data.extension !== extension ||
      data.enabled !== true || !data.id) {
    throw new Error('extension_lookup_unavailable');
  }
  return data;
}
