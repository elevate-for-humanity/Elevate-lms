/**
 * Account-bound invoice identity. The paid application verifier requires
 * the invoice customer email to match the authenticated account email.
 * Application references and form fields are not ownership evidence.
 */

export const PAYER_IDENTITY_REQUIRED_ERROR =
  'Enter your name and email so QuickBooks can create the invoice.';

export const ACCOUNT_EMAIL_REQUIRED_ERROR =
  'Your account needs a valid email address before payment. Update your account email or contact admissions.';

export const ACCOUNT_REQUIRED_FOR_PAYMENT_ERROR =
  'Sign in or create your free Elevate account to complete payment.';

export const ACCOUNT_REQUIRED_ERROR =
  'Sign in or create your free Elevate account to continue.';

export interface PayerIdentity {
  displayName: string;
  email: string;
  source: 'session';
}

export interface PayerIdentitySources {
  sessionName?: string | null;
  sessionEmail?: string | null;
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
  const email = cleanEmail(sources.sessionEmail);
  if (!isPayerEmail(email)) return null;
  const matchingFormName = cleanEmail(sources.payerEmail) === email
    ? cleanName(sources.payerName)
    : '';
  return {
    displayName: cleanName(sources.sessionName) || matchingFormName || email,
    email,
    source: 'session',
  };
}
