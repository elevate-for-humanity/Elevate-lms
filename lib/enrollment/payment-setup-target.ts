/**
 * Canonical Marketing checkout context. Keep only non-identity navigation
 * fields. Names, emails, license keys, arbitrary URLs and tracking data must
 * never be copied into a login redirect or the legacy payment-setup hop.
 */
const CHECKOUT_VALUES: Record<string, RegExp> = {
  ref: /^[a-z0-9_-]{1,100}$/i,
  payment_plan: /^(full|installments)$/,
  payment_method: /^(quickbooks|affirm)$/,
  funding: /^(self_pay|workone|wioa|wrg|jri|grant|employer|employer_sponsored)$/,
  coupon: /^[a-z0-9_-]{1,80}$/i,
  down_payment: /^\d{1,8}(\.\d{1,2})?$/,
  partner: /^(enchanted-hearts|healthcare-training)$/,
};

export function paymentSetupTarget(
  program: string,
  search: string | URLSearchParams,
): string {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const kept = new URLSearchParams();
  for (const [key, pattern] of Object.entries(CHECKOUT_VALUES)) {
    const value = params.get(key);
    if (value && pattern.test(value)) kept.set(key, value);
  }
  const query = kept.toString();
  return `/enroll/${encodeURIComponent(program)}${query ? `?${query}` : ''}`;
}

/** Only an exact Marketing-owned enrollment route may resume after shared login. */
export function enrollmentCheckoutReturn(target: string, marketingHost: string): string | null {
  try {
    if (!target || target.startsWith('//') || /[\\\r\n]/.test(target)) return null;
    if (!target.startsWith('/') && !/^https?:\/\//i.test(target)) return null;
    const owner = new URL(marketingHost);
    if (!['http:', 'https:'].includes(owner.protocol) || owner.username || owner.password ||
        owner.pathname !== '/' || owner.search || owner.hash) return null;
    const url = new URL(target, owner.origin);
    if (url.origin !== owner.origin || url.username || url.password) return null;
    const match = /^\/enroll\/([a-z0-9_-]{1,150})\/?$/i.exec(url.pathname);
    if (!match) return null;
    return new URL(paymentSetupTarget(match[1], url.searchParams), owner.origin).toString();
  } catch {
    return null;
  }
}
