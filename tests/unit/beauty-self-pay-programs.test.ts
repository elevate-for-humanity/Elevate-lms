import { describe, expect, it } from 'vitest';
import {
  BEAUTY_SELF_PAY_PROGRAM_SLUGS,
  isBeautySelfPayOnlyProgram,
  isBlockedBeautyWorkforceFunding,
  isWorkforceFundingType,
} from '@/lib/programs/beauty-self-pay-programs';

// Owner rule (Elizabeth, 2026-12-04): barber, cosmetology, esthetician, and
// nail technician apprenticeships are self-pay ONLY — no WIOA / WorkOne /
// Workforce Ready Grant funding.
describe('beauty self-pay-only programs', () => {
  it('lists exactly the four beauty apprenticeship programs', () => {
    expect([...BEAUTY_SELF_PAY_PROGRAM_SLUGS]).toEqual([
      'barber-apprenticeship',
      'cosmetology-apprenticeship',
      'esthetician-apprenticeship',
      'nail-technician-apprenticeship',
    ]);
  });

  it.each(BEAUTY_SELF_PAY_PROGRAM_SLUGS)('recognizes %s as self-pay only', (slug) => {
    expect(isBeautySelfPayOnlyProgram(slug)).toBe(true);
  });

  it.each(['barber', 'Barber Apprenticeship', 'cosmetology', 'esthetician', 'esthetics', 'nail', 'nail-tech', 'manicurist'])(
    'recognizes beauty program alias %s',
    (alias) => {
      expect(isBeautySelfPayOnlyProgram(alias)).toBe(true);
    },
  );

  it.each(['hvac-technician', 'cdl-training', 'culinary-apprenticeship', 'bookkeeping', 'cna', ''])(
    'does not treat %s as a beauty self-pay-only program',
    (program) => {
      expect(isBeautySelfPayOnlyProgram(program)).toBe(false);
    },
  );

  it.each(['wioa', 'WIOA', 'wrg', 'workone', 'WorkOne', 'work_one'])(
    'treats %s as workforce funding',
    (funding) => {
      expect(isWorkforceFundingType(funding)).toBe(true);
    },
  );

  it.each(['self_pay', 'employer_sponsored', 'jri', 'not_sure', 'grant', ''])(
    'does not treat %s as workforce funding',
    (funding) => {
      expect(isWorkforceFundingType(funding)).toBe(false);
    },
  );

  it('blocks only the workforce-funding + beauty-program combination', () => {
    expect(isBlockedBeautyWorkforceFunding('barber-apprenticeship', 'wioa')).toBe(true);
    expect(isBlockedBeautyWorkforceFunding('nail-technician-apprenticeship', 'wrg')).toBe(true);
    expect(isBlockedBeautyWorkforceFunding('barber-apprenticeship', 'self_pay')).toBe(false);
    expect(isBlockedBeautyWorkforceFunding('hvac-technician', 'wioa')).toBe(false);
    expect(isBlockedBeautyWorkforceFunding('culinary-apprenticeship', 'wioa')).toBe(false);
  });
});
