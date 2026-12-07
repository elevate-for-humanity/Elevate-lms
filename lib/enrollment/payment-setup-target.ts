/**
 * Target for the legacy /programs/[program]/payment-setup redirect.
 *
 * After an application is submitted, the applications API sends a self-pay
 * applicant to /programs/<slug>/payment-setup?ref=<reference> to pay. The
 * redirect used to drop the entire query string, so the application
 * reference — and with it the applicant's submitted name/email — never
 * reached the enroll page, and the payment step had no identity to invoice.
 * Preserve the checkout context (application reference, payer identity,
 * payment choices) across the hop to the canonical enroll page.
 */
const PRESERVED_PARAMS = [
  'ref',
  'payer_name',
  'payer_email',
  'payment_plan',
  'payment_method',
  'funding',
  'coupon',
] as const;

export function paymentSetupTarget(
  program: string,
  search: string | URLSearchParams,
): string {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const kept = new URLSearchParams();
  for (const key of PRESERVED_PARAMS) {
    const value = params.get(key);
    if (value) kept.set(key, value);
  }
  const query = kept.toString();
  return `/enroll/${encodeURIComponent(program)}${query ? `?${query}` : ''}`;
}
