/**
 * Supersonic Fast Cash structured data (schema.org TaxService).
 * Facts corrected Dec 27, 2026 against the owner-approved asset set:
 * listings phone +1-317-760-7908, legal name with DBA, the business's own
 * domain as the canonical URL, published prices only, and the truthful
 * prepare-only filing note (the workspace prepares; it does not submit
 * returns to the IRS).
 */
export const supersonicBusiness = {
  '@context': 'https://schema.org',
  '@type': 'TaxService',
  name: 'Supersonic Fast Cash',
  legalName: 'HOTT KAMODITTY DBA Supersonic Fast Cash',
  url: 'https://supersonicfastcash.org/',
  telephone: '+1-317-760-7908',
  priceRange: '$0-$75',
  address: {
    '@type': 'PostalAddress',
    streetAddress: '120 East Market St, Suite 930',
    addressLocality: 'Indianapolis',
    addressRegion: 'IN',
    postalCode: '46204',
    addressCountry: 'US',
  },
  areaServed: { '@type': 'City', name: 'Indianapolis' },
  parentOrganization: {
    '@type': 'Organization',
    name: 'Elevate for Humanity',
    url: 'https://www.elevateforhumanity.org',
  },
  description:
    'Tax preparation service in Indianapolis, Indiana. Professional tax preparation, a free-to-start guided online tax preparation workspace, and tax-business training. The online workspace prepares returns only; it does not submit returns to the IRS.',
  makesOffer: [
    {
      '@type': 'Offer',
      name: 'Online workspace — starting a return and base federal preparation',
      price: '0',
      priceCurrency: 'USD',
    },
    {
      '@type': 'Offer',
      name: 'Free preparation for qualifying simple returns (first W-2, seniors, students, people with disabilities)',
      price: '0',
      priceCurrency: 'USD',
    },
    { '@type': 'Offer', name: 'State return preparation', price: '40', priceCurrency: 'USD' },
    { '@type': 'Offer', name: 'Electronic transmission (per return)', price: '35', priceCurrency: 'USD' },
    { '@type': 'Offer', name: 'Schedule C — Business Income preparation', price: '35', priceCurrency: 'USD' },
  ],
};
