/**
 * Canonical host-shop subscription tiers — the single source for the tier
 * amounts and labels every host-shop surface must use.
 *
 * Payout unification (Dec 13, 2026): the QuickBooks checkout route and the
 * subscription lifecycle module each carried a literal copy of this table.
 * Two literal copies are a drift risk on money values, so both now import
 * from here. This module is deliberately dependency-free so the API route
 * can import it without pulling in the retired provider lifecycle module.
 */
export type HostShopTier = 'bronze' | 'silver' | 'gold' | 'platinum';

export const HOST_SHOP_TIER_AMOUNTS: Record<HostShopTier, number> = {
  bronze: 14900,
  silver: 29900,
  gold: 49900,
  platinum: 99900,
};

export const HOST_SHOP_TIER_LABELS: Record<HostShopTier, string> = {
  bronze: 'Bronze Host Partner',
  silver: 'Silver Growth Partner',
  gold: 'Gold Business Accelerator',
  platinum: 'Platinum Elite Partner',
};

export function isHostShopTier(value: unknown): value is HostShopTier {
  return typeof value === 'string' && value in HOST_SHOP_TIER_AMOUNTS;
}
