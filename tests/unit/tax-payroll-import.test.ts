import { describe, it, expect } from 'vitest';
import {
  QUICKBOOKS_PAYROLL_API_STEP,
  W2_PAYROLL_PROVIDERS,
  aggregateOwnPayrollW2,
  getW2ProviderAdapter,
  mapW2FieldsToConfirmPayload,
  registerW2ProviderAdapter,
  socialSecurityWagesCentsForLine,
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

  it('lists Our own payroll first, as the connected route', () => {
    const [first, ...rest] = W2_PAYROLL_PROVIDERS;
    expect(first.id).toBe('own_payroll');
    expect(first.kind).toBe('own_payroll');
    expect(first.partnerGate).toBeNull();
    expect(first.note).toContain('Connected');
    expect(rest.map((p) => p.id)).toContain('portal_document');
  });

  it('reports outside networks as not connected — no partner-agreement framing', () => {
    for (const provider of W2_PAYROLL_PROVIDERS.filter((p) => p.kind === 'partner_network')) {
      expect(getW2ProviderAdapter(provider.id)).toBeNull();
      const started = startPayrollImport(provider.id);
      expect('error' in started).toBe(false);
      if (!('error' in started)) {
        expect(started.status).toBe('provider_not_connected');
        if (started.status === 'provider_not_connected') {
          expect(started.gate).toContain('Not connected');
          // The owner's ruling: her own payroll is the path; outside
          // networks are not gated on an agreement she must obtain.
          expect(started.gate).not.toContain('Owner to obtain');
          expect(started.gate.toLowerCase()).not.toContain('agreement');
        }
      }
    }
  });

  it('names the one QuickBooks Payroll step when the own-payroll adapter is absent', () => {
    expect(getW2ProviderAdapter('own_payroll')).toBeNull();
    const started = startPayrollImport('own_payroll');
    expect('error' in started).toBe(false);
    if (!('error' in started)) {
      expect(started.status).toBe('provider_not_connected');
      if (started.status === 'provider_not_connected') {
        expect(started.gate).toBe(QUICKBOOKS_PAYROLL_API_STEP);
        expect(started.gate).toContain('QuickBooks Payroll API');
      }
    }
  });

  it('routes Our own payroll to the employer-side fetch once the adapter registers', () => {
    registerW2ProviderAdapter({
      providerId: 'own_payroll',
      fetchW2: async () => ({ fields: {}, sourceRef: 'test' }),
    });
    const started = startPayrollImport('own_payroll');
    expect('error' in started).toBe(false);
    if (!('error' in started)) {
      expect(started.status).toBe('own_payroll_fetch');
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

describe('own-payroll W-2 totals (the firm’s own payroll engine math)', () => {
  const lineA = {
    employeeId: 'emp-1',
    grossCents: 2_000_000, // $20,000
    federalCents: 200_000,
    socialSecurityCents: 124_000,
    medicareCents: 29_000,
    additionalMedicareCents: 0,
    stateCents: 59_000,
    priorSocialSecurityWagesCents: 0,
  };
  const lineB = {
    employeeId: 'emp-1',
    grossCents: 17_000_000, // $170,000
    federalCents: 3_400_000,
    socialSecurityCents: 1_019_900,
    medicareCents: 246_500,
    additionalMedicareCents: 0,
    stateCents: 501_500,
    priorSocialSecurityWagesCents: 2_000_000,
  };

  it('caps Social Security wages at the remaining wage base, per line', () => {
    expect(socialSecurityWagesCentsForLine(lineA)).toBe(2_000_000);
    // $184,500 base − $20,000 prior = $164,500 of room on a $170,000 line.
    expect(socialSecurityWagesCentsForLine(lineB)).toBe(16_450_000);
  });

  it('sums a tax year of approved-run lines into W-2 boxes, in dollars', () => {
    const totals = aggregateOwnPayrollW2([lineA, lineB]);
    expect(totals.wages).toBe(190_000);
    expect(totals.federalWithholding).toBe(36_000);
    expect(totals.socialSecurityWages).toBe(184_500); // the year lands exactly on the cap
    expect(totals.socialSecurityTax).toBe(11_439);
    expect(totals.medicareWages).toBe(190_000);
    expect(totals.medicareTax).toBe(2_755);
    expect(totals.stateWages).toBe(190_000);
    expect(totals.stateWithholding).toBe(5_605);
  });
});
