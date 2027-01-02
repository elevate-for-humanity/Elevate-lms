import { describe, expect, it } from 'vitest';
import { RAPIDS_VERIFIED_INVENTORY } from '@/lib/apprenticeship/rapids-verified-inventory';
import {
  BEAUTY_APPRENTICESHIP_SLUGS,
  buildRegisteredBeautyFaqAnswer,
  getRegisteredBeautyOccupations,
} from '@/lib/apprenticeship/registered-beauty-occupations';

/**
 * Regression guard for the Dec 29, 2026 FAQ defect: the public FAQ hardcoded
 * Barber as the only federally registered beauty apprenticeship while the
 * canonical RAPIDS-verified inventory records four. The FAQ answer is now
 * derived from the inventory; these tests fail if the derivation and the
 * inventory ever disagree again.
 */
describe('FAQ registered beauty apprenticeships vs canonical RAPIDS inventory', () => {
  it('derives exactly the registered beauty occupations from the inventory', () => {
    const occupations = getRegisteredBeautyOccupations();
    expect(occupations.map((occupation) => occupation.code)).toEqual([
      '0030CB',
      '2089CB',
      '0096HY',
      '2090CB',
    ]);
    for (const occupation of occupations) {
      expect(occupation.status).toBe('Registered');
    }
  });

  it('names every registered beauty occupation and its code in the FAQ answer', () => {
    const answer = buildRegisteredBeautyFaqAnswer();
    for (const occupation of getRegisteredBeautyOccupations()) {
      expect(answer).toContain(occupation.title);
      expect(answer).toContain(occupation.code);
    }
    expect(answer).toContain(RAPIDS_VERIFIED_INVENTORY.registrationNumber);
  });

  it('never presents one beauty occupation as the only registered one', () => {
    const answer = buildRegisteredBeautyFaqAnswer();
    expect(answer).not.toMatch(/is the beauty occupation/i);
    expect(answer).not.toMatch(/only .* registered/i);
  });

  it('forces a conscious FAQ review when the inventory changes', () => {
    // Every inventory occupation is either in the beauty set the FAQ reads
    // or one of the known non-beauty occupations. If RAPIDS gains or loses
    // an occupation, this fails until the FAQ derivation is revisited.
    const nonBeauty = RAPIDS_VERIFIED_INVENTORY.occupations
      .filter(
        (occupation) =>
          !(BEAUTY_APPRENTICESHIP_SLUGS as readonly string[]).includes(occupation.slug),
      )
      .map((occupation) => occupation.code);
    expect(nonBeauty).toEqual(['0688CB', '3010CB']);
    expect(RAPIDS_VERIFIED_INVENTORY.occupations).toHaveLength(6);
  });
});
