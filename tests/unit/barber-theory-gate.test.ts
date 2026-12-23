import { describe, expect, it } from 'vitest';
import {
  BARBER_THEORY_REQUIRED_HOURS,
  evaluateBarberTheoryGate,
  isBarberProgramSlug,
} from '@/lib/apprenticeship/barber-theory-gate';

describe('barber theory gate — time limit removed (Elizabeth, Dec 23, 2026)', () => {
  it('does not lock barber theory below 200 approved shop hours', () => {
    expect(evaluateBarberTheoryGate({ programSlug: 'barber-apprenticeship', approvedShopHours: 199.99 })).toMatchObject({
      applies: true,
      locked: false,
      requiredHours: BARBER_THEORY_REQUIRED_HOURS,
      remainingHours: 0,
    });
  });

  it('does not lock barber theory at zero approved shop hours', () => {
    expect(evaluateBarberTheoryGate({ programSlug: 'barber-apprenticeship', approvedShopHours: 0 })).toMatchObject({
      applies: true,
      locked: false,
      remainingHours: 0,
    });
  });

  it('stays open at exactly 200 approved shop hours', () => {
    expect(evaluateBarberTheoryGate({ programSlug: 'barber-apprenticeship-level-1', approvedShopHours: 200 })).toMatchObject({
      applies: true,
      locked: false,
      remainingHours: 0,
    });
  });

  it('does not gate other apprenticeships', () => {
    expect(isBarberProgramSlug('cosmetology-apprenticeship')).toBe(false);
    expect(evaluateBarberTheoryGate({ programSlug: 'cosmetology-apprenticeship', approvedShopHours: 0 })).toMatchObject({
      applies: false,
      locked: false,
    });
  });
});
