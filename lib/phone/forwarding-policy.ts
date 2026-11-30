export const ADMIN_FORWARDING_NUMBER = '+13179562748';

/**
 * Administrator cell forwarding is authorized only for the extension the
 * phone system itself designates as its administrator
 * (phone_systems.admin_extension — '100' in production), never for a
 * hardcoded extension number. The remaining gates are unchanged: the
 * platform (non-tenant) system only, and an admin/super_admin role.
 */
export function adminForwardingAllowed(
  system: { tenant_id?: string | null; admin_extension?: string | null } | null,
  extension: { extension?: string } | null,
  roles: readonly string[],
): boolean {
  const adminExtension = system?.admin_extension;
  return (
    system?.tenant_id === null &&
    typeof adminExtension === 'string' &&
    adminExtension.length > 0 &&
    extension?.extension === adminExtension &&
    roles.some((role) => role === 'admin' || role === 'super_admin')
  );
}
