/**
 * Payer identity for program enrollment checkout.
 *
 * QuickBooks cannot create an invoice without a customer name and email —
 * the store's implementation checkout learned this first and collects the
 * buyer's name and email up front ("Enter your name and email so QuickBooks
 * can create the invoice."). The enroll flow never collected either: it
 * derived the invoice customer solely from the signed-in session, so any
 * applicant whose session/profile carried no email died at invoice creation
 * behind the generic "Failed to create QuickBooks invoice" message, and an
 * applicant arriving from a submitted application had their identity dropped
 * at the payment-setup redirect.
 *
 * Resolution order (first valid email wins):
 *   1. session — the signed-in learner's profile/auth email. Authoritative:
 *      paid-invoice verification matches the invoice customer email against
 *      the learner's account email, so a session email is never overridden.
 *   2. application — the identity on the applicant's submitted application
 *      (resolved server-side from the application reference).
 *   3. form — the name/email collected on the enroll page before payment.
 */

export const PAYER_IDENTITY_REQUIRED_ERROR =
  'Enter your name and email so QuickBooks can create the invoice.';

export const ACCOUNT_REQUIRED_FOR_PAYMENT_ERROR =
  'Sign in or create your free Elevate account to complete payment. The name and email you entered stay on this page, so you will not have to enter them again.';

export const ACCOUNT_REQUIRED_ERROR =
  'Sign in or create your free Elevate account to continue.';

export interface PayerIdentity {
  displayName: string;
  email: string;
  source: 'session' | 'application' | 'form';
}

export interface PayerIdentitySources {
  sessionName?: string | null;
  sessionEmail?: string | null;
  applicationName?: string | null;
  applicationEmail?: string | null;
  payerName?: string | null;
  payerEmail?: string | null;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isPayerEmail(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.trim().length <= 254 &&
    EMAIL_PATTERN.test(value.trim())
  );
}

function cleanName(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, 160) : '';
}

function cleanEmail(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function resolvePayerIdentity(sources: PayerIdentitySources): PayerIdentity | null {
  const candidates: Array<{ email: string; name: string; source: PayerIdentity['source'] }> = [
    { email: cleanEmail(sources.sessionEmail), name: cleanName(sources.sessionName), source: 'session' },
    {
      email: cleanEmail(sources.applicationEmail),
      name: cleanName(sources.applicationName),
      source: 'application',
    },
    { email: cleanEmail(sources.payerEmail), name: cleanName(sources.payerName), source: 'form' },
  ];
  const chosen = candidates.find((candidate) => isPayerEmail(candidate.email));
  if (!chosen) return null;
  const displayName =
    chosen.name || candidates.map((candidate) => candidate.name).find(Boolean) || chosen.email;
  return { displayName, email: chosen.email, source: chosen.source };
}
