import { describe, expect, it } from 'vitest';
import { COSMETOLOGY } from '@/data/programs/cosmetology-apprenticeship';
import { HAIR_STYLIST_PROGRAM } from '@/lib/apprenticeship/hair-stylist-program';
import { RAPIDS_VERIFIED_INVENTORY } from '@/lib/apprenticeship/rapids-verified-inventory';
import { validateProgram } from '@/lib/programs/program-schema';

const hourErrors = (program: typeof COSMETOLOGY) =>
  validateProgram(program).filter(error => error.field === 'hoursBreakdown');

describe('registered hybrid Hair Stylist public program contract', () => {
  it('validates the 154 RTI hours independently of the hybrid work schedule', () => {
    expect(hourErrors(COSMETOLOGY)).toEqual([]);
  });
  it('rejects a missing or inaccurate related instruction allocation', () => {
    for (const hours of [0, 153, 155, 2000]) {
      expect(hourErrors({
        ...COSMETOLOGY, hoursBreakdown: { modules: [{ label: 'RTI', hours }] },
      })).toHaveLength(1);
    }
  });
  it('retains ordinary calendar-hours validation for other programs', () => {
    expect(hourErrors({ ...COSMETOLOGY, slug: 'other-program', programType: 'workforce' })).toHaveLength(1);
    expect(hourErrors({
      ...COSMETOLOGY, slug: 'other-program', programType: 'workforce',
      hoursBreakdown: { modules: [{ label: 'Training', hours: 2000 }] },
    })).toEqual([]);
  });
  it('discloses the verified registration without substituting inventory for signed standards', () => {
    const occupation = RAPIDS_VERIFIED_INVENTORY.occupations.find(item => item.slug === COSMETOLOGY.slug);
    expect(occupation?.status).toBe('Registered');
    expect(occupation?.code).toBe(HAIR_STYLIST_PROGRAM.rapidsCode);
    const disclosure = COSMETOLOGY.complianceAlignment.find(item => item.standard === 'Federal registration disclosure')?.description;
    expect(disclosure).toContain(HAIR_STYLIST_PROGRAM.rapidsCode);
    expect(disclosure).toContain('signed occupation outline');
    expect(disclosure).not.toContain('not included');
  });
});
