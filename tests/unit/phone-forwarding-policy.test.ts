import { describe, expect, it } from 'vitest';
import { ADMIN_FORWARDING_NUMBER, adminForwardingAllowed } from '@/lib/phone/forwarding-policy';

describe('cellular forwarding policy', () => {
  it('authorizes the administrator extension the phone system configures', () => {
    // Production shape: phone_systems.admin_extension is '100'.
    const system = { tenant_id: null, admin_extension: '100' };
    expect(adminForwardingAllowed(system, { extension: '100' }, ['admin'])).toBe(true);
    expect(adminForwardingAllowed(system, { extension: '100' }, ['super_admin'])).toBe(true);
    expect(ADMIN_FORWARDING_NUMBER).toBe('+13179562748');
    // A hardcoded legacy extension is not authorized when the system
    // configures a different administrator extension.
    expect(adminForwardingAllowed(system, { extension: '0' }, ['admin'])).toBe(false);
    expect(adminForwardingAllowed(system, { extension: '104' }, ['admin'])).toBe(false);
  });

  it('follows the configured extension when it changes', () => {
    const system = { tenant_id: null, admin_extension: '0' };
    expect(adminForwardingAllowed(system, { extension: '0' }, ['admin'])).toBe(true);
    expect(adminForwardingAllowed(system, { extension: '100' }, ['admin'])).toBe(false);
  });

  it('keeps the tenant and role gates, and fails closed without a configured extension', () => {
    const system = { tenant_id: null, admin_extension: '100' };
    expect(adminForwardingAllowed({ ...system, tenant_id: 'customer' }, { extension: '100' }, ['admin'])).toBe(false);
    expect(adminForwardingAllowed(system, { extension: '100' }, ['staff'])).toBe(false);
    expect(adminForwardingAllowed({ tenant_id: null }, { extension: '100' }, ['admin'])).toBe(false);
    expect(adminForwardingAllowed({ tenant_id: null, admin_extension: null }, { extension: '100' }, ['admin'])).toBe(false);
    expect(adminForwardingAllowed({ tenant_id: null, admin_extension: '' }, { extension: '' }, ['admin'])).toBe(false);
    expect(adminForwardingAllowed(null, { extension: '100' }, ['admin'])).toBe(false);
    expect(adminForwardingAllowed(system, null, ['admin'])).toBe(false);
  });
});
