/**
 * Disposable production QA identities use the reserved .invalid domain.
 * They must exercise real authorization and persistence paths without sending
 * customer-facing or staff-facing operational notifications.
 */
export function isQaE2EIdentity(email: string | null | undefined): boolean {
  return String(email || '').trim().toLowerCase().endsWith('@qa.invalid');
}

/**
 * The platform's QA-fixture identity test for public listings: the same
 * identity pattern the host-shop public loader applies in
 * lib/programs/host-shops.ts (isPubliclyListedHostShop). Public directory
 * loaders fail closed for synthetic records — QA fixtures and reserved-domain
 * placeholder identities never render as real listings. The record itself is
 * never deleted; it is only filtered from the public surface.
 */
const QA_FIXTURE_IDENTITY_PATTERN =
  /\[qa(?:\s+e2e)?\]|qa[ -]?e2e|qa test|test only|100 qa test way|@qa\.invalid|@example\.(?:com|org|net)|@test\.|\.invalid\b/;

export function isQaFixtureIdentity(identityParts: Array<string | null | undefined>): boolean {
  const identity = identityParts.filter(Boolean).join(' ').toLowerCase();
  return QA_FIXTURE_IDENTITY_PATTERN.test(identity);
}
