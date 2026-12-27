import { describe, it, expect } from 'vitest';
import {
  W2_PAYROLL_PROVIDERS,
  getW2ProviderAdapter,
  mapW2FieldsToConfirmPayload,
  startPayrollImport,
} from '@/lib/tax-software/payroll-import';

describe('payroll W-2 import seam', () => {
  it('makes the portal-document path available today with guided steps', () => {
    const started = startPayrollImport('portal_document');
    expect('error' in started).toBe(false);
    if (!('error' in started)) {
      expect(started.status).toBe('guided_steps_issued');
      if (started.status === 'guided_steps_issued') {
        expect(started.steps.length).toBeGreaterThanOrEqual(3);
        // The steps must never ask for the payroll password.
        expect(started.steps.join(' ').toLowerCase()).toContain('never asks for that password');
      }
    }
  });

  it('reports partner networks as not connected, with the gate named', () => {
    for (const provider of W2_PAYROLL_PROVIDERS.filter((p) => p.kind === 'partner_network')) {
      expect(getW2ProviderAdapter(provider.id)).toBeNull();
      const started = startPayrollImport(provider.id);
      expect('error' in started).toBe(false);
      if (!('error' in started)) {
        expect(started.status).toBe('provider_not_connected');
        if (started.status === 'provider_not_connected') {
          expect(started.gate).toContain('Owner to obtain');
        }
      }
    }
  });

  it('rejects an unknown provider', () => {
    expect('error' in startPayrollImport('carrier_pigeon')).toBe(true);
  });

  it('maps pulled fields into exactly the confirm-door contract', () => {
    const payload = mapW2FieldsToConfirmPayload({
      employerEin: '35-1234567',
      employerName: 'Acme LLC',
      wages: 42000,
      medicareTax: 609,
      somethingElse: 'must not pass through',
    });
    expect(payload.employerEin).toBe('35-1234567');
    expect(payload.wages).toBe(42000);
    expect(payload.federalWithholding).toBeNull();
    expect('somethingElse' in payload).toBe(false);
  });
});
