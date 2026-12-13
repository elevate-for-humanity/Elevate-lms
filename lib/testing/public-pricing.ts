export type PublicTestingPricingState = 'verified' | 'quote';

/**
 * Public checkout must never charge provider-cost estimates.
 *
 * Only providers with an explicitly verified retail price belong in this map.
 * Provider pricing modules may still contain internal planning estimates; those
 * estimates are intentionally not treated as public checkout authority.
 */
const VERIFIED_PUBLIC_PRICING: Record<
  string,
  { state: 'verified'; verifiedOn: string; note: string }
> = Object.fromEntries(
  // 'careersafe' removed Dec 13, 2026: its pricing module costs are
  // self-labeled estimates and no reseller authorization or provider
  // agreement exists in any record searched, so per this module's own rule
  // ("Public checkout must never charge provider-cost estimates") CareerSafe
  // pricing is NOT verified public authority. Re-add only with a provider
  // agreement and confirmed costs on record.
  [
    'esco',
    'nrf',
    'certiport',
    'nha',
    'workkeys',
    'midland',
  ].map((providerKey) => [
    providerKey,
    {
      state: 'verified' as const,
      verifiedOn: '2026-08-25',
      note:
        'Owner-approved retail pricing, including Elevate markup, is resolved from the canonical provider pricing module.',
    },
  ]),
);

export function getPublicTestingPricingState(providerKey: string): PublicTestingPricingState {
  return VERIFIED_PUBLIC_PRICING[providerKey]?.state ?? 'quote';
}

export function isPublicTestingPriceVerified(providerKey: string): boolean {
  return getPublicTestingPricingState(providerKey) === 'verified';
}

export function getPublicTestingPricingNote(providerKey: string): string {
  const verified = VERIFIED_PUBLIC_PRICING[providerKey];
  if (verified) return `${verified.note} Verified ${verified.verifiedOn}.`;
  return 'Current provider cost must be confirmed before payment. No estimated provider fee is charged online.';
}
