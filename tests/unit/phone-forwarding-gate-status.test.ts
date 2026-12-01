import { describe, expect, it } from 'vitest';
import { evaluateForwardingGateStatus } from '@/lib/phone/forwarding-gate-status';
import { ADMIN_FORWARDING_NUMBER } from '@/lib/phone/forwarding-policy';

const system = { tenant_id: null, admin_extension: '100', status: 'active' };
const adminRow = {
  extension: '100',
  enabled: true,
  admin_external_fallback: true,
  external_fallback_number: ADMIN_FORWARDING_NUMBER,
  ring_mode: 'ring',
};

describe('cellular forwarding gate status', () => {
  it('reads ON when every gate condition holds', () => {
    const status = evaluateForwardingGateStatus({
      system,
      adminExtension: adminRow,
      roles: ['admin'],
    });
    expect(status.state).toBe('on');
    expect(status.summary).toBe('Forwarding to your cell is on.');
    expect(status.reasons).toEqual([]);
    expect(status.values).toEqual({
      adminExtension: '100',
      forwardingEnabled: true,
      forwardingNumber: '+13179562748',
      ringMode: 'ring',
    });
  });

  it('reads OFF — not blocked — when only the forwarding switch is off', () => {
    const status = evaluateForwardingGateStatus({
      system,
      adminExtension: { ...adminRow, admin_external_fallback: false },
      roles: ['admin'],
    });
    expect(status.state).toBe('off');
    expect(status.summary).toBe('Forwarding to your cell is off.');
    expect(status.reasons).toHaveLength(1);
    expect(status.reasons[0]).toMatch(/switched off/);
  });

  it('names the failing condition when the destination number is wrong', () => {
    const status = evaluateForwardingGateStatus({
      system,
      adminExtension: { ...adminRow, external_fallback_number: '+13175550199' },
      roles: ['admin'],
    });
    expect(status.state).toBe('blocked');
    expect(status.summary).toBe('Forwarding to your cell is blocked.');
    expect(status.reasons.join(' ')).toMatch(/not the approved administrator number/);
    expect(status.reasons.join(' ')).toContain('+13175550199');
    expect(status.values.forwardingNumber).toBe('+13175550199');
  });

  it('names Do Not Disturb as the failing condition', () => {
    const status = evaluateForwardingGateStatus({
      system,
      adminExtension: { ...adminRow, ring_mode: 'do_not_disturb' },
      roles: ['admin'],
    });
    expect(status.state).toBe('blocked');
    expect(status.reasons.join(' ')).toMatch(/Do Not Disturb/);
  });

  it('names the extension mismatch when the admin row is not the admin extension', () => {
    const status = evaluateForwardingGateStatus({
      system,
      adminExtension: { ...adminRow, extension: '104' },
      roles: ['admin'],
    });
    expect(status.state).toBe('blocked');
    expect(status.reasons.join(' ')).toMatch(/not the configured administrator extension/);
  });

  it('names the tenant gate when the system is a tenant system', () => {
    const status = evaluateForwardingGateStatus({
      system: { ...system, tenant_id: 'customer' },
      adminExtension: adminRow,
      roles: ['admin'],
    });
    expect(status.state).toBe('blocked');
    expect(status.reasons.join(' ')).toMatch(/tenant workspace/);
  });

  it('names the missing administrator extension', () => {
    const status = evaluateForwardingGateStatus({
      system: { tenant_id: null, admin_extension: null, status: 'active' },
      adminExtension: null,
      roles: ['admin'],
    });
    expect(status.state).toBe('blocked');
    expect(status.reasons.join(' ')).toMatch(/No administrator extension is configured/);
  });

  it('names a paused administrator extension and a non-admin caller', () => {
    const paused = evaluateForwardingGateStatus({
      system,
      adminExtension: { ...adminRow, enabled: false },
      roles: ['admin'],
    });
    expect(paused.state).toBe('blocked');
    expect(paused.reasons.join(' ')).toMatch(/paused/);

    const staff = evaluateForwardingGateStatus({
      system,
      adminExtension: adminRow,
      roles: ['staff'],
    });
    expect(staff.state).toBe('blocked');
    expect(staff.reasons.join(' ')).toMatch(/administrator role/);
  });

  it('reads unknown when no phone system is configured', () => {
    const status = evaluateForwardingGateStatus({
      system: null,
      adminExtension: null,
      roles: ['admin'],
    });
    expect(status.state).toBe('unknown');
    expect(status.reasons.join(' ')).toMatch(/No phone system is configured/);
  });

  it('names an inactive phone system status', () => {
    const status = evaluateForwardingGateStatus({
      system: { ...system, status: 'suspended' },
      adminExtension: adminRow,
      roles: ['admin'],
    });
    expect(status.state).toBe('blocked');
    expect(status.reasons.join(' ')).toMatch(/not active/);
  });
});
