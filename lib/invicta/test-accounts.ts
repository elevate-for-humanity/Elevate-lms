/**
 * Test-account classification for Invicta owner reporting.
 *
 * Elizabeth's rule: test/QA accounts must never be blended into the real
 * customer count. The Dec 25–26 Invicta QA accounts carry no metadata
 * marker (their auth `qa_e2e` flag is null), so classification is derived
 * from the identities the platform's own QA work used, as recorded in the
 * Dec 26 test reports:
 *
 * - Any address at the reserved `qa.invalid` domain (RFC 2606-style
 *   throwaway domain used by every scripted QA sign-up).
 * - Any address whose local part starts with `qa-` or `qa_` (the naming
 *   convention for QA accounts on real domains, e.g.
 *   `qa-plugins-biz-20261225@elevateforhumanity.org`).
 * - Named platform test identities in INVICTA_TEST_EMAILS below.
 *
 * Anything else is treated as a real customer. When in doubt, an account
 * is a customer — never the reverse.
 */

/**
 * Named platform test identities that do not match the patterns above.
 * - playreview@elevateforhumanity.org — the Google Play reviewer login.
 *   It must stay in place while the Play review is pending, and it is a
 *   test account, never a customer.
 */
export const INVICTA_TEST_EMAILS: ReadonlySet<string> = new Set([
  'playreview@elevateforhumanity.org',
]);

export function isInvictaTestAccount(email: string | null | undefined): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  if (INVICTA_TEST_EMAILS.has(normalized)) return true;
  const at = normalized.lastIndexOf('@');
  if (at < 0) return false;
  const local = normalized.slice(0, at);
  const domain = normalized.slice(at + 1);
  if (domain === 'qa.invalid') return true;
  if (local.startsWith('qa-') || local.startsWith('qa_')) return true;
  return false;
}
