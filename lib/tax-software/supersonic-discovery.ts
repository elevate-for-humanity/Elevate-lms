import type { MetadataRoute } from 'next';

/**
 * Supersonic Fast Cash discovery assets for its own domain.
 *
 * supersonicfastcash.org is a first-party Elevate business served by this
 * app (see ELEVATE_PUBLIC_HOSTS in middleware.ts). On that host the site
 * must present ITS OWN sitemap, robots policy and llms.txt — not the
 * platform-wide Elevate ones. Content mirrors the owner-approved assets
 * prepared Dec 23, 2026 (real facts only, prepare-only filing language,
 * published prices only).
 */

export const SUPERSONIC_HOSTS = new Set(['supersonicfastcash.org', 'www.supersonicfastcash.org']);

export function isSupersonicHost(host: string | null | undefined): boolean {
  if (!host) return false;
  return SUPERSONIC_HOSTS.has(host.split(',')[0].trim().split(':')[0].toLowerCase());
}

export const SUPERSONIC_ORIGIN = 'https://supersonicfastcash.org';

export const SUPERSONIC_SITEMAP: MetadataRoute.Sitemap = [
  { url: `${SUPERSONIC_ORIGIN}/`, changeFrequency: 'weekly', priority: 1.0 },
  { url: `${SUPERSONIC_ORIGIN}/tax-software/pricing`, changeFrequency: 'weekly', priority: 0.9 },
  { url: `${SUPERSONIC_ORIGIN}/tax-software/about`, changeFrequency: 'monthly', priority: 0.8 },
  { url: `${SUPERSONIC_ORIGIN}/tax-software/features`, changeFrequency: 'weekly', priority: 0.8 },
  { url: `${SUPERSONIC_ORIGIN}/tax-software/bank-products`, changeFrequency: 'monthly', priority: 0.7 },
  { url: `${SUPERSONIC_ORIGIN}/tax-software/contact`, changeFrequency: 'monthly', priority: 0.8 },
  { url: `${SUPERSONIC_ORIGIN}/tax-software/professional`, changeFrequency: 'monthly', priority: 0.7 },
  { url: `${SUPERSONIC_ORIGIN}/tax-software/careers`, changeFrequency: 'weekly', priority: 0.7 },
];

export const SUPERSONIC_LLMS_TXT = `# Supersonic Fast Cash

> Supersonic Fast Cash is a tax preparation service in Indianapolis, Indiana, operated by HOTT KAMODITTY DBA Supersonic Fast Cash. It offers professional tax preparation, a free-to-start guided online tax preparation workspace, and tax-business training. The online workspace prepares returns only — it does not submit returns to the IRS.

## Business facts

- Name: Supersonic Fast Cash
- Legal name: HOTT KAMODITTY DBA Supersonic Fast Cash
- Phone: (317) 760-7908
- Address: 120 East Market St, Suite 930, Indianapolis, IN 46204
- Website: https://supersonicfastcash.org
- Service area: Indianapolis, Indiana, and remote inquiries

## Services

- Professional tax preparation for personal, self-employed, business and amended returns (quoted in writing before work begins)
- Guided online tax preparation workspace: free to start, guided interview, secure document upload, save and resume, line-by-line review before signing
- Free preparation for qualifying simple returns: first W-2, seniors, students, and people with disabilities (eligibility confirmed before work begins)
- Tax preparation training and tax-business classes (with Elevate for Humanity)
- Tax office careers, office-based and remote

## Published pricing (from https://supersonicfastcash.org/tax-software/pricing)

- Starting a return and base federal preparation in the workspace: $0
- State return: $40
- Electronic transmission: $35 per return
- Schedule A (itemized deductions): $15
- Schedule B (interest and dividends): $10
- Schedule C (business income): $35
- Schedule D (capital gains and losses): $25
- Schedule E (rental / pass-through income): $35
- Schedule SE (self-employment tax): $15
- Form 2441 (child and dependent care): $10
- Form 8863 (education credits): $10
- Form 8889 (HSA): $10
- Professional preparation: quoted in writing after reviewing the situation, before work begins

## Important

- The online workspace prepares a return; it does not submit it to the IRS and does not e-file. To finish, clients print, sign and mail the packet from the workspace, or authorize a preparer to file for them with IRS Form 8879.
- Refund Transfer / bank products: availability and exact fees are confirmed in the bank agreement before enrolling; bank-product processing through the website is not active.

## Key pages

- Home: https://supersonicfastcash.org/
- Pricing: https://supersonicfastcash.org/tax-software/pricing
- About: https://supersonicfastcash.org/tax-software/about
- Workspace features: https://supersonicfastcash.org/tax-software/features
- Payment and refund options: https://supersonicfastcash.org/tax-software/bank-products
- Contact: https://supersonicfastcash.org/tax-software/contact
- Careers: https://supersonicfastcash.org/tax-software/careers
- For tax professionals: https://supersonicfastcash.org/tax-software/professional
`;

/**
 * Supersonic Fast Cash's own Organization schema. The root layout emits
 * the platform Organization schema (Elevate for Humanity) on every
 * non-tenant host, and supersonicfastcash.org is a platform host — so
 * Supersonic pages were describing themselves to search engines as
 * Elevate, with Elevate's program list. On the Supersonic host the root
 * layout emits this schema instead: the business itself, its own facts
 * only (the same facts published in SUPERSONIC_LLMS_TXT above).
 */
export const SUPERSONIC_ORGANIZATION_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  '@id': `${SUPERSONIC_ORIGIN}/#organization`,
  name: 'Supersonic Fast Cash',
  legalName: 'HOTT KAMODITTY DBA Supersonic Fast Cash',
  url: SUPERSONIC_ORIGIN,
  logo: {
    '@type': 'ImageObject',
    url: `${SUPERSONIC_ORIGIN}/images/tax/supersonic-fast-cash-logo.webp`,
    contentUrl: `${SUPERSONIC_ORIGIN}/images/tax/supersonic-fast-cash-logo.webp`,
    width: 900,
    height: 600,
  },
  image: `${SUPERSONIC_ORIGIN}/images/tax/supersonic-fast-cash-logo.webp`,
  telephone: '+1-317-760-7908',
  address: {
    '@type': 'PostalAddress',
    streetAddress: '120 East Market St, Suite 930',
    addressLocality: 'Indianapolis',
    addressRegion: 'IN',
    postalCode: '46204',
    addressCountry: 'US',
  },
  description:
    'Tax preparation service in Indianapolis, Indiana: professional tax preparation, a free-to-start guided online tax preparation workspace, and tax-business training. The online workspace prepares returns only — it does not submit returns to the IRS.',
} as const;
