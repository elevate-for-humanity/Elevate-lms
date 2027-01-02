import { RAPIDS_VERIFIED_INVENTORY } from './rapids-verified-inventory';

/**
 * The beauty occupations inside the canonical RAPIDS-verified inventory.
 *
 * The public FAQ answer about federally registered beauty apprenticeships
 * is DERIVED from the inventory through this module, so public copy cannot
 * drift from the registration record again (the previous hardcoded FAQ
 * answer named Barber alone while the inventory records four registered
 * beauty occupations). If an occupation's registration changes in the
 * inventory, the derived FAQ text changes with it, and the regression test
 * in tests/unit/faq-registered-beauty.test.ts fails until the beauty set
 * below is consciously revisited.
 */
export const BEAUTY_APPRENTICESHIP_SLUGS = [
  'barber-apprenticeship',
  'cosmetology-apprenticeship',
  'esthetician-apprenticeship',
  'nail-technician-apprenticeship',
] as const;

export function getRegisteredBeautyOccupations() {
  return RAPIDS_VERIFIED_INVENTORY.occupations.filter((occupation) =>
    (BEAUTY_APPRENTICESHIP_SLUGS as readonly string[]).includes(occupation.slug),
  );
}

export function buildRegisteredBeautyFaqAnswer(): string {
  const occupations = getRegisteredBeautyOccupations();
  const list = occupations
    .map((occupation) => `${occupation.title} (${occupation.code})`)
    .join(', ');
  return (
    `Elevate's federally registered beauty apprenticeships are: ${list}. ` +
    `Each is registered under the U.S. Department of Labor Registered Apprenticeship ` +
    `program ${RAPIDS_VERIFIED_INVENTORY.registrationNumber} (sponsor ` +
    `${RAPIDS_VERIFIED_INVENTORY.sponsor}), as recorded in the canonical ` +
    `RAPIDS-verified inventory. A beauty pathway not listed there must not be ` +
    `represented as federally registered. Registration is not a guarantee of ` +
    `host-shop placement, state licensure, or availability for a specific start date.`
  );
}
