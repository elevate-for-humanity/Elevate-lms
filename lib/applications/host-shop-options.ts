/**
 * Host-shop picker options for the application referral step (Dec 18, 2026).
 *
 * The choices are built from the actual approved host-shop records served by
 * the canonical loader (lib/programs/host-shops `getApprovedShops`) — every
 * cosmetology salon, barber shop, and other approved host shop — never a
 * hard-coded list, so a shop added later appears automatically. The area
 * shown next to each name is the shop record's own city/state; nothing is
 * invented, and a record without a city simply shows its name.
 */

export interface HostShopOption {
  id: string;
  name: string;
  city: string;
  state: string;
}

/** "Indianapolis, IN" from the shop record's own fields; '' when it has no city. */
export function hostShopAreaLabel(shop: Pick<HostShopOption, 'city' | 'state'>): string {
  const city = (shop.city || '').trim();
  const state = (shop.state || '').trim();
  if (!city) return '';
  return state ? `${city}, ${state}` : city;
}

/**
 * The picker's display string for one shop: "DBO Hair Studios —
 * Indianapolis, IN". This exact string is what gets stored as the referral
 * answer when the shop is picked, so the application always carries the
 * shop's name and area in readable form.
 */
export function hostShopOptionLabel(shop: HostShopOption): string {
  const area = hostShopAreaLabel(shop);
  return area ? `${shop.name} — ${area}` : shop.name;
}

/**
 * Resolve a stored referral answer back to the picked shop's id, by matching
 * the exact label the picker generated from the same records. Returns null
 * for free-text referrals, the "not listed" / "none" answers, and blanks —
 * the name is always carried in the referral value itself regardless.
 */
export function resolveReferralShopId(
  shops: readonly HostShopOption[],
  referralAnswer: string | undefined | null,
): string | null {
  const answer = (referralAnswer || '').trim();
  if (!answer) return null;
  const match = shops.find((shop) => hostShopOptionLabel(shop) === answer);
  return match?.id ?? null;
}
